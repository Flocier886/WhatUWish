package com.flocier.test.domain.memory;

import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import com.flocier.domain.agent.runtime.memory.working.WorkingMemoryCompactionBudget;
import com.flocier.domain.agent.runtime.memory.working.WorkingMemoryCompactionPrompt;
import com.flocier.domain.agent.runtime.memory.working.WorkingMemoryCompactor;
import org.junit.Assert;
import org.junit.Test;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** 工作记忆压缩纯算法定向测试：预算切分、硬保留、摘要协议、drop-oldest 与失败输入。 */
public class WorkingMemoryCompactorTest {
    private final WorkingMemoryCompactor compactor = new WorkingMemoryCompactor();

    @Test
    public void thresholdUsesSmallWindowFloorAndWindowCeiling() {
        WorkingMemoryCompactionBudget defaults = WorkingMemoryCompactionBudget.defaults();
        Assert.assertEquals(75_000, defaults.threshold());
        Assert.assertEquals(850, defaults.withContextWindow(1_000, 0.5).threshold());
        Assert.assertEquals(64_000, defaults.withContextWindow(80_000, 0.5).threshold());
        Assert.assertEquals(54_400, defaults.withContextWindow(64_000, 0.5).threshold());
        Assert.assertEquals(500_000, defaults.withContextWindow(1_000_000, 0.5).threshold());

        List<LlmMessage> messages = List.of(user("hello"));
        int messageTokens = compactor.estimateTokens(messages);
        Assert.assertEquals(messageTokens, compactor.estimateRequestTokens(null, null, messages));
        Assert.assertEquals(messageTokens + compactor.estimateText("system") + compactor.estimateText("tools"),
                compactor.estimateRequestTokens("system", "tools", messages));
    }

    @Test
    public void estimateTokensCountsRoleToolCallIdAndToolArguments() {
        ToolCall call = call("call-1", "search", "{\"q\":\"hello\"}");
        LlmMessage tool = LlmMessage.builder().role(LlmMessageRole.TOOL)
                .toolCallId("call-1").content("result").build();
        LlmMessage assistant = LlmMessage.builder().role(LlmMessageRole.ASSISTANT)
                .content("calling").toolCalls(List.of(call)).build();
        int assistantTokens = compactor.estimateMessageTokens(assistant);
        int toolTokens = compactor.estimateMessageTokens(tool);
        Assert.assertTrue(assistantTokens > compactor.estimateText("calling"));
        Assert.assertTrue(toolTokens > compactor.estimateText("result") + compactor.estimateText("call-1"));
        Assert.assertEquals(assistantTokens + toolTokens,
                compactor.estimateTokens(List.of(assistant, tool)));
    }

    @Test
    public void microcompactClearsOldToolsTruncatesRecentAndKeepsToolCallId() {
        ToolCall c1 = call("c1", "read", "{}");
        ToolCall c2 = call("c2", "read", "{}");
        ToolCall c3 = call("c3", "read", "{}");
        LlmMessage recentTool = LlmMessage.builder().role(LlmMessageRole.TOOL)
                .toolCallId("c3").content("y".repeat(100))
                .metadata(new java.util.LinkedHashMap<>(java.util.Map.of("origin", "c3"))).build();
        List<LlmMessage> source = List.of(
                user("start"),
                LlmMessage.builder().role(LlmMessageRole.ASSISTANT).toolCalls(List.of(c1)).build(),
                LlmMessage.builder().role(LlmMessageRole.TOOL).toolCallId("c1").content("x".repeat(100)).build(),
                LlmMessage.builder().role(LlmMessageRole.ASSISTANT).toolCalls(List.of(c2)).build(),
                LlmMessage.builder().role(LlmMessageRole.TOOL).toolCallId("c2").content("z".repeat(100)).build(),
                LlmMessage.builder().role(LlmMessageRole.ASSISTANT).toolCalls(List.of(c3)).build(),
                recentTool,
                user("latest task"));

        List<LlmMessage> result = compactor.microcompact(source, 1, 10);

        Assert.assertEquals(WorkingMemoryCompactor.CLEARED_TOOL_RESULT, result.get(2).getContent());
        Assert.assertEquals("c1", result.get(2).getToolCallId());
        Assert.assertEquals(WorkingMemoryCompactor.CLEARED_TOOL_RESULT, result.get(4).getContent());
        Assert.assertTrue(result.get(6).getContent().endsWith("[truncated tool result]"));
        Assert.assertEquals("c3", result.get(6).getToolCallId());
        Assert.assertEquals("c3", result.get(6).getMetadata().get("origin"));
        Assert.assertTrue(compactor.estimateTokens(result) < compactor.estimateTokens(source));
        Assert.assertTrue(compactor.microcompact(null, 1, 1).isEmpty());
    }

    @Test
    public void splitRespectsProtectionTokenBudgetsAndWholeToolGroups() {
        List<LlmMessage> history = historyWithToolGroups();
        WorkingMemoryCompactionBudget budget = WorkingMemoryCompactionBudget.defaults()
                .withContextWindow(20_000, 0.5)
                .withKeepLimits(50, 2, 800)
                .withProtection(2, 2)
                .withContentLimits(1000, 400, 200);

        WorkingMemoryCompactor.Window window = compactor.split(history, budget);

        Assert.assertNotNull(window);
        Assert.assertTrue(window.head().size() >= 2);
        Assert.assertEquals("intro", window.head().get(0).getContent());
        Assert.assertEquals("a1", window.head().get(1).getContent());
        Assert.assertFalse(window.middle().isEmpty());
        Assert.assertTrue(containsContent(window.tail(), "latest task"));
        Assert.assertTrue(containsContent(window.tail(), "latest answer"));
        Assert.assertTrue(compactor.estimateTokens(window.tail()) <= 800);
        Assert.assertTrue(textMessageCount(window.tail()) >= 2);
        assertToolPairsWithin(window.head());
        assertToolPairsWithin(window.middle());
        assertToolPairsWithin(window.tail());
    }

    @Test
    public void splitReturnsNullWhenThereAreFewerThanThreeGroupsOrNoMiddle() {
        WorkingMemoryCompactionBudget budget = WorkingMemoryCompactionBudget.defaults();
        Assert.assertNull(compactor.split(List.of(user("a"), assistant("b")), budget));
        Assert.assertNull(compactor.split(List.of(
                user("a"),
                LlmMessage.builder().role(LlmMessageRole.ASSISTANT)
                        .toolCalls(List.of(call("c1", "read", "{}"))).build(),
                LlmMessage.builder().role(LlmMessageRole.TOOL).toolCallId("c1").content("x").build()),
                budget));
    }

    @Test
    public void splitPullsLatestUserFromMiddleIntoTail() {
        List<LlmMessage> history = new ArrayList<>();
        history.add(user("intro"));
        history.add(assistant("a1"));
        history.add(user("u2"));
        history.add(assistant("a2"));
        history.add(user("latest task"));
        for (int i = 0; i < 20; i++) history.add(assistant("tail " + i + " " + "x".repeat(1000)));
        WorkingMemoryCompactionBudget budget = WorkingMemoryCompactionBudget.defaults()
                .withContextWindow(20_000, 0.5)
                .withKeepLimits(50, 2, 400)
                .withProtection(2, 2);

        WorkingMemoryCompactor.Window window = compactor.split(history, budget);

        Assert.assertNotNull(window);
        Assert.assertTrue(containsContent(window.tail(), "latest task"));
        Assert.assertTrue(containsContent(window.head(), "intro"));
    }

    @Test
    public void splitSafelyNoOpsWhenLatestUserFallsInsideProtectedHead() {
        List<LlmMessage> history = new ArrayList<>();
        history.add(user("intro"));
        history.add(assistant("a1"));
        history.add(user("latest task"));
        for (int i = 0; i < 12; i++) history.add(assistant("tail " + i + " " + "x".repeat(1000)));
        WorkingMemoryCompactionBudget budget = WorkingMemoryCompactionBudget.defaults()
                .withContextWindow(20_000, 0.5)
                .withKeepLimits(50, 2, 400)
                .withProtection(3, 2);

        WorkingMemoryCompactor.Window window = compactor.split(history, budget);

        // 保护头部已经覆盖最新任务；无法在不拆边界的前提下提供 middle 时安全 no-op。
        Assert.assertNull(window);
    }

    @Test
    public void summaryIsUniqueAtIndexZeroForPreviousAtZeroOrOne() {
        String old = WorkingMemoryCompactor.SUMMARY_PREFIX + "\nold facts";

        WorkingMemoryCompactor.Window atZero = new WorkingMemoryCompactor.Window(
                List.of(user(old)), List.of(user("middle")),
                List.of(user("latest task"), assistant("answer")), "old facts");
        List<LlmMessage> first = compactor.buildCompacted(atZero, "## Goal\nupdated");
        Assert.assertEquals(1, summaryCount(first));
        Assert.assertTrue(compactor.isSummary(first.get(0)));
        Assert.assertTrue(containsContent(first, "latest task"));
        Assert.assertTrue(WorkingMemoryCompactionPrompt.unwrapSummary(first.get(0).getContent())
                .contains("latest task"));

        WorkingMemoryCompactor.Window atOne = new WorkingMemoryCompactor.Window(
                List.of(user("intro"), user(old)), List.of(user("middle")),
                List.of(user("latest task"), assistant("answer")), "old facts");
        List<LlmMessage> second = compactor.buildCompacted(atOne, "## Goal\nupdated");
        Assert.assertEquals(1, summaryCount(second));
        Assert.assertTrue(compactor.isSummary(second.get(0)));
        Assert.assertEquals(1, countOccurrences(second.get(0).getContent(), WorkingMemoryCompactor.SUMMARY_PREFIX));
        Assert.assertTrue(containsContent(second, "latest task"));
    }

    @Test
    public void summaryCleansAnalysisTagsLegacyAndAlreadyWrappedText() {
        String tagged = "<analysis>private reasoning</analysis><summary>## Goal\nUse evidenced facts.</summary>";
        WorkingMemoryCompactor.Window window = new WorkingMemoryCompactor.Window(
                List.of(user("intro")), List.of(user("middle")),
                List.of(user("latest task"), assistant("answer")), null);
        List<LlmMessage> taggedResult = compactor.buildCompacted(window, tagged);
        String taggedContent = taggedResult.get(0).getContent();
        Assert.assertFalse(taggedContent.contains("<analysis>"));
        Assert.assertFalse(taggedContent.contains("<summary>"));
        Assert.assertTrue(taggedContent.contains("## Goal"));
        Assert.assertEquals(1, summaryCount(taggedResult));

        String wrapped = WorkingMemoryCompactionPrompt.wrapSummaryForReinject("## Goal\nwrapped once", true);
        List<LlmMessage> wrappedResult = compactor.buildCompacted(window, wrapped);
        Assert.assertEquals(1, summaryCount(wrappedResult));
        Assert.assertEquals(1, countOccurrences(wrappedResult.get(0).getContent(),
                WorkingMemoryCompactor.SUMMARY_PREFIX));
        Assert.assertEquals(1, countOccurrences(wrappedResult.get(0).getContent(),
                "This is a compressed checkpoint"));

        String legacy = WorkingMemoryCompactionPrompt.LEGACY_CONTINUATION
                + "\n\n## Historical Task Snapshot\nolder facts";
        WorkingMemoryCompactor.Window legacyWindow = new WorkingMemoryCompactor.Window(
                List.of(user(legacy)), List.of(user("middle")),
                List.of(user("latest task"), assistant("answer")), "older facts");
        List<LlmMessage> legacyResult = compactor.buildCompacted(legacyWindow, "## Goal\nlegacy updated");
        Assert.assertEquals(1, summaryCount(legacyResult));
        Assert.assertTrue(compactor.isSummary(legacyResult.get(0)));
    }

    @Test
    public void handoffMergesAdjacentSameRoleAndKeepsCheckpointForToolOnlyTail() {
        WorkingMemoryCompactor.Window conflict = new WorkingMemoryCompactor.Window(
                List.of(user("old user"), assistant("old answer")), List.of(),
                List.of(assistant("new answer"), user("latest task")), null);
        List<LlmMessage> merged = compactor.buildCompacted(conflict, "## Goal\nkeep facts");
        assertNoAdjacentVisibleSameRole(merged);
        Assert.assertTrue(compactor.isSummary(merged.get(0)));
        Assert.assertTrue(containsContent(merged, "latest task"));
        Assert.assertTrue(containsContent(merged, "new answer"));

        WorkingMemoryCompactor.Window toolOnlyTail = new WorkingMemoryCompactor.Window(
                List.of(), List.of(),
                List.of(LlmMessage.builder().role(LlmMessageRole.TOOL)
                        .toolCallId("orphan").content("result").build()), null);
        List<LlmMessage> toolOnlyResult = compactor.buildCompacted(toolOnlyTail, "## Goal\ncheckpoint");
        Assert.assertEquals(1, toolOnlyResult.size());
        Assert.assertTrue(compactor.isSummary(toolOnlyResult.get(0)));
    }

    @Test
    public void serializeUsesHeadTailTruncationAndSummaryInputLimit() {
        WorkingMemoryCompactionBudget perMessage = WorkingMemoryCompactionBudget.defaults()
                .withContentLimits(100, 40, 30).withSummaryInputLimit(1000);
        String one = compactor.serializeForSummarizer(
                List.of(user("a".repeat(500))), perMessage);
        Assert.assertTrue(one.contains("[truncated]"));
        Assert.assertTrue(one.length() <= 1000);
        Assert.assertTrue(one.startsWith("[USER]: "));

        List<LlmMessage> many = new ArrayList<>();
        for (int i = 0; i < 20; i++) many.add(user("b".repeat(150)));
        WorkingMemoryCompactionBudget limited = WorkingMemoryCompactionBudget.defaults()
                .withContentLimits(200, 100, 50).withSummaryInputLimit(200);
        String truncated = compactor.serializeForSummarizer(many, limited);
        Assert.assertTrue(truncated.length() <= 200);
        Assert.assertTrue(truncated.contains("middle input omitted"));

        Assert.assertEquals(4, compactor.serialize(List.of(user("long content")), 4).length());
    }

    @Test
    public void localFallbackHasTenSectionsGroundsLatestUserAndIsSmallerThanInput() {
        List<LlmMessage> middle = new ArrayList<>();
        for (int i = 0; i < 20; i++) {
            middle.add(user("fact " + i + " " + "x".repeat(2000)));
            middle.add(assistant("answer " + i + " " + "y".repeat(2000)));
        }
        WorkingMemoryCompactionBudget budget = WorkingMemoryCompactionBudget.defaults()
                .withContentLimits(200, 100, 50);
        String summary = compactor.buildStaticFallbackSummary(middle, "previous goal",
                "latest task marker", budget);

        for (String heading : List.of("## Historical Task Snapshot", "## Goal",
                "## Constraints & Preferences", "## Completed Actions", "## Active State",
                "## Blocked", "## Key Decisions", "## Resolved Questions",
                "## Relevant Files", "## Critical Context")) {
            Assert.assertTrue("missing " + heading, summary.contains(heading));
        }
        Assert.assertTrue(summary.contains("latest task marker"));
        Assert.assertTrue(compactor.estimateText(summary) < compactor.estimateTokens(middle));
    }

    @Test
    public void dropOldestClampsTargetKeepsSummaryLatestUserAndAssistant() {
        List<LlmMessage> source = List.of(
                user(WorkingMemoryCompactor.SUMMARY_PREFIX + "\nold facts"),
                user("old user " + "x".repeat(2000)),
                assistant("old answer " + "y".repeat(2000)),
                user("latest task"),
                assistant("latest answer"));
        List<LlmMessage> result = compactor.dropOldestToFit(source, -10);

        Assert.assertTrue(compactor.isSummary(result.get(0)));
        Assert.assertTrue(containsExactContent(result, "latest task"));
        Assert.assertTrue(containsExactContent(result, "latest answer"));
        Assert.assertTrue(result.size() < source.size());
    }

    @Test
    public void dropOldestDeletesWholeToolGroupsAndStopsWhenNothingRemovable() {
        List<LlmMessage> source = List.of(
                user("old user"),
                LlmMessage.builder().role(LlmMessageRole.ASSISTANT)
                        .toolCalls(List.of(call("c1", "read", "{}"))).build(),
                LlmMessage.builder().role(LlmMessageRole.TOOL).toolCallId("c1")
                        .content("observation " + "z".repeat(2000)).build(),
                user("latest task"),
                assistant("latest answer"));
        List<LlmMessage> result = compactor.dropOldestToFit(source, 1);
        Assert.assertFalse(result.stream().anyMatch(m -> m.getRole() == LlmMessageRole.TOOL));
        assertToolPairsWithin(result);
        Assert.assertTrue(containsExactContent(result, "latest task"));

        List<LlmMessage> summaryOnly = List.of(user(WorkingMemoryCompactor.SUMMARY_PREFIX + "\nfacts"));
        Assert.assertEquals(1, compactor.dropOldestToFit(summaryOnly, 1).size());
    }

    @Test
    public void sanitizeRemovesOrphansMissingResultsBlankIdsAndEmptyAssistant() {
        ToolCall kept = call("keep", "read", "{}");
        ToolCall missing = call("missing", "read", "{}");
        ToolCall blank = call(" ", "read", "{}");
        List<LlmMessage> source = List.of(
                user("question"),
                LlmMessage.builder().role(LlmMessageRole.ASSISTANT).content("calling")
                        .toolCalls(List.of(kept, missing, blank)).build(),
                LlmMessage.builder().role(LlmMessageRole.TOOL).toolCallId("keep").content("ok").build(),
                LlmMessage.builder().role(LlmMessageRole.TOOL).toolCallId("orphan").content("orphan").build(),
                LlmMessage.builder().role(LlmMessageRole.ASSISTANT).build(),
                LlmMessage.builder().role(LlmMessageRole.ASSISTANT).content("").toolCalls(List.of()).build(),
                LlmMessage.builder().role(LlmMessageRole.ASSISTANT).toolCalls(List.of(blank)).build());

        List<LlmMessage> clean = compactor.sanitizeToolProtocol(source);

        Assert.assertFalse(clean.stream().anyMatch(m -> m.getRole() == LlmMessageRole.TOOL
                && !"keep".equals(m.getToolCallId())));
        LlmMessage assistant = clean.stream()
                .filter(m -> m.getRole() == LlmMessageRole.ASSISTANT && "calling".equals(m.getContent()))
                .findFirst().orElseThrow();
        Assert.assertEquals(1, assistant.getToolCalls().size());
        Assert.assertEquals("keep", assistant.getToolCalls().get(0).getId());
        Assert.assertTrue(clean.stream().anyMatch(m -> "(empty assistant message)".equals(m.getContent())));
        Assert.assertTrue(clean.stream().anyMatch(m -> "(tool call removed)".equals(m.getContent())));
    }

    @Test
    public void truncateHeadForCompactRetryDropsWholeToolGroups() {
        ToolCall call = call("c1", "read", "{}");
        List<LlmMessage> source = List.of(
                LlmMessage.builder().role(LlmMessageRole.ASSISTANT).toolCalls(List.of(call)).build(),
                LlmMessage.builder().role(LlmMessageRole.TOOL).toolCallId("c1").content("x").build(),
                user("next"));
        List<LlmMessage> truncated = compactor.truncateHeadForCompactRetry(source);
        Assert.assertNotNull(truncated);
        Assert.assertEquals(1, truncated.size());
        Assert.assertEquals("next", truncated.get(0).getContent());
        Assert.assertNull(compactor.truncateHeadForCompactRetry(List.of(user("only"))));
        Assert.assertNull(compactor.truncateHeadForCompactRetry(null));
    }

    @Test
    public void publicMethodsAreNullAndEmptySafe() {
        Assert.assertEquals(0, compactor.estimateTokens(null));
        Assert.assertEquals(0, compactor.estimateTokens(List.of()));
        Assert.assertEquals(0, compactor.estimateRequestTokens(null, null, null));
        Assert.assertTrue(compactor.microcompact(null, 1, 1).isEmpty());
        Assert.assertNull(compactor.split(null, WorkingMemoryCompactionBudget.defaults()));
        Assert.assertNull(compactor.split(List.of(), WorkingMemoryCompactionBudget.defaults()));
        Assert.assertTrue(compactor.buildCompacted(null, null).isEmpty());
        Assert.assertTrue(compactor.dropOldestToFit(null, 10).isEmpty());
        Assert.assertTrue(compactor.sanitizeToolProtocol(null).isEmpty());
        Assert.assertFalse(compactor.isSummary(null));
        Assert.assertEquals("", compactor.serialize(null, 10));
        Assert.assertEquals("", compactor.serializeForSummarizer(null,
                WorkingMemoryCompactionBudget.defaults()));
        Assert.assertEquals("", compactor.latestActionableUser(null));
        Assert.assertEquals(0, compactor.alignBoundaryForward(null, 3));
        Assert.assertEquals(0, compactor.adjustHeadEndToPreserveToolPairs(null, 3, 10));
    }

    private List<LlmMessage> historyWithToolGroups() {
        List<LlmMessage> history = new ArrayList<>();
        history.add(user("intro"));
        history.add(assistant("a1"));
        history.add(user("u2"));
        history.add(LlmMessage.builder().role(LlmMessageRole.ASSISTANT)
                .content("working").toolCalls(List.of(call("c1", "read", "{}"))).build());
        history.add(LlmMessage.builder().role(LlmMessageRole.TOOL).toolCallId("c1")
                .content("observe1 " + "x".repeat(3000)).build());
        history.add(user("u3"));
        history.add(assistant("a3"));
        history.add(user("u4"));
        history.add(LlmMessage.builder().role(LlmMessageRole.ASSISTANT)
                .content("working2").toolCalls(List.of(call("c2", "read", "{}"))).build());
        history.add(LlmMessage.builder().role(LlmMessageRole.TOOL).toolCallId("c2")
                .content("observe2 " + "y".repeat(3000)).build());
        history.add(user("latest task"));
        history.add(assistant("latest answer"));
        return history;
    }

    private void assertToolPairsWithin(List<LlmMessage> slice) {
        Set<String> calls = new HashSet<>();
        Set<String> results = new HashSet<>();
        for (LlmMessage message : slice) {
            if (message.getRole() == LlmMessageRole.ASSISTANT && message.getToolCalls() != null) {
                for (ToolCall call : message.getToolCalls()) if (call.getId() != null) calls.add(call.getId());
            }
            if (message.getRole() == LlmMessageRole.TOOL && message.getToolCallId() != null) {
                results.add(message.getToolCallId());
            }
        }
        Assert.assertTrue("orphan tool result in slice", calls.containsAll(results));
        Assert.assertTrue("missing tool result in slice", results.containsAll(calls));
    }

    private void assertNoAdjacentVisibleSameRole(List<LlmMessage> messages) {
        LlmMessage previous = null;
        for (LlmMessage message : messages) {
            if (message.getRole() == LlmMessageRole.TOOL) continue;
            if (previous != null && previous.getRole() == message.getRole()) {
                Assert.fail("adjacent " + message.getRole() + " messages");
            }
            previous = message;
        }
    }

    private int summaryCount(List<LlmMessage> messages) {
        int count = 0;
        for (LlmMessage message : messages) if (compactor.isSummary(message)) count++;
        return count;
    }

    private int countOccurrences(String text, String needle) {
        if (text == null || needle == null || needle.isEmpty()) return 0;
        int count = 0;
        int index = 0;
        while ((index = text.indexOf(needle, index)) >= 0) {
            count++;
            index += needle.length();
        }
        return count;
    }

    private boolean containsContent(List<LlmMessage> messages, String content) {
        return messages.stream().anyMatch(m -> m.getContent() != null && m.getContent().contains(content));
    }

    private boolean containsExactContent(List<LlmMessage> messages, String content) {
        return messages.stream().anyMatch(m -> content.equals(m.getContent()));
    }

    private int textMessageCount(List<LlmMessage> messages) {
        int count = 0;
        for (LlmMessage message : messages) {
            if (message.getRole() == LlmMessageRole.USER && message.getContent() != null
                    && !message.getContent().isBlank()) count++;
            else if (message.getRole() == LlmMessageRole.ASSISTANT
                    && message.getContent() != null && !message.getContent().isBlank()
                    && (message.getToolCalls() == null || message.getToolCalls().isEmpty())) count++;
        }
        return count;
    }

    private LlmMessage user(String content) {
        return LlmMessage.builder().role(LlmMessageRole.USER).content(content).build();
    }

    private LlmMessage assistant(String content) {
        return LlmMessage.builder().role(LlmMessageRole.ASSISTANT).content(content).build();
    }

    private ToolCall call(String id, String name, String arguments) {
        return ToolCall.builder().id(id).type("function")
                .function(ToolCall.Function.builder().name(name).arguments(arguments).build()).build();
    }
}
