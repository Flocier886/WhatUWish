package com.flocier.domain.agent.runtime.memory.working;

import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * 参考 master 的工作记忆压缩纯算法：microcompact → full compact 辅助 → drop-oldest。
 *
 * <p>切片按 token 预算进行，永不拆开 assistant {@code tool_calls} 与其 {@code TOOL} 结果；
 * 最新非摘要 USER 与最近可见 ASSISTANT 硬保留在 tail（无法保留时返回 null 安全 no-op）。</p>
 */
@Component
public class WorkingMemoryCompactor {
    /** 旧 TOOL 正文被清理后的模型可见占位符。 */
    public static final String CLEARED_TOOL_RESULT = "[Old tool result content cleared]";
    /** 已压缩历史的识别围栏，用于后续压缩时迭代更新摘要。 */
    public static final String SUMMARY_PREFIX = WorkingMemoryCompactionPrompt.SUMMARY_PREFIX;
    /** 仅在有限前缀内识别旧摘要，避免把历史正文中的同名文本当摘要。 */
    public static final int SUMMARY_PREFIX_SCAN_LIMIT = 12;
    public static final String TRUNCATED_MARKER = "\n...[truncated]...\n";
    public static final String MIDDLE_OMITTED_MARKER = "\n...[middle input omitted]...\n";

    /** 按消息角色、正文、toolCallId 及工具参数粗估 token；null/空返回 0。 */
    public int estimateTokens(List<LlmMessage> messages) {
        if (messages == null || messages.isEmpty()) return 0;
        int sum = 0;
        for (LlmMessage message : messages) sum += estimateMessageTokens(message);
        return sum;
    }

    public int estimateMessageTokens(LlmMessage message) {
        if (message == null) return 0;
        int tokens = 4;
        tokens += estimateText(message.getRole() == null ? null : message.getRole().name());
        tokens += estimateText(message.getContent());
        tokens += estimateText(message.getToolCallId());
        if (message.getToolCalls() != null) {
            for (ToolCall call : message.getToolCalls()) {
                if (call == null) continue;
                tokens += estimateText(call.getId());
                tokens += estimateText(call.getType());
                if (call.getFunction() != null) {
                    tokens += estimateText(call.getFunction().getName());
                    tokens += estimateText(call.getFunction().getArguments());
                }
            }
        }
        return tokens;
    }

    /** 统一 4 chars/token 粗估，避免中文 1 char/token 造成约 4 倍高估。 */
    public int estimateText(String text) {
        if (text == null || text.isEmpty()) return 0;
        return (text.length() + 3) / 4;
    }

    /** 整包口径：SYSTEM + 工具描述 + 消息；审计 before/after 必须使用同一口径。 */
    public int estimateRequestTokens(String systemPrompt, String toolDescription, List<LlmMessage> messages) {
        return estimateText(systemPrompt) + estimateText(toolDescription) + estimateTokens(messages);
    }

    /** 清理较老的 TOOL 正文，并对近期过长 TOOL 正文截断，保留角色及 toolCallId。 */
    public List<LlmMessage> microcompact(List<LlmMessage> messages, int keepRecent, int maxChars) {
        if (messages == null) return List.of();
        if (messages.isEmpty()) return List.of();
        List<Integer> tools = new ArrayList<>();
        for (int i = 0; i < messages.size(); i++) {
            LlmMessage message = messages.get(i);
            if (message != null && message.getRole() == LlmMessageRole.TOOL) tools.add(i);
        }
        int keep = Math.max(0, keepRecent);
        Set<Integer> recent = new HashSet<>(tools.subList(Math.max(0, tools.size() - keep), tools.size()));
        List<LlmMessage> result = new ArrayList<>(messages);
        for (int index : tools) {
            LlmMessage old = messages.get(index);
            String content = old.getContent();
            if (!recent.contains(index) && !CLEARED_TOOL_RESULT.equals(content)) {
                result.set(index, copyWithContent(old, CLEARED_TOOL_RESULT));
            } else if (recent.contains(index) && content != null && maxChars > 0 && content.length() > maxChars) {
                result.set(index, copyWithContent(old, content.substring(0, maxChars) + "\n...[truncated tool result]"));
            }
        }
        return result;
    }

    /** 旧签名兼容：默认预算 + 调用方指定的 keep minimums。 */
    public Window split(List<LlmMessage> messages, int keepMinTokens, int keepMinTextMessages) {
        return split(messages, WorkingMemoryCompactionBudget.defaults()
                .withKeepMinimums(keepMinTokens, keepMinTextMessages));
    }

    /**
     * 按 token 预算切出 head/middle/tail。groups < 3、无有效 middle 或最新任务无法保留在 tail 时返回 null。
     */
    public Window split(List<LlmMessage> messages, WorkingMemoryCompactionBudget budget) {
        if (messages == null || messages.isEmpty() || budget == null) return null;
        List<Group> groups = groups(messages);
        if (groups.size() < 3) return null;

        int previousIndex = findPreviousSummary(messages);
        String previousSummary = previousIndex >= 0
                ? WorkingMemoryCompactionPrompt.unwrapSummary(messages.get(previousIndex).getContent())
                : null;

        int lastUser = latestUserIndex(messages);
        int lastAssistant = latestVisibleAssistantIndex(messages);

        int wanted = previousIndex >= 0
                ? Math.max(previousIndex + 1, 1)
                : Math.max(0, budget.protectFirstN());
        int headEnd = headEndForProtect(messages, wanted);

        // 最新 USER / ASSISTANT 落在 head 时缩小 head，优先让 tail 能覆盖它们。
        if (lastUser >= 0) headEnd = Math.min(headEnd, groupStartContaining(groups, lastUser));
        if (lastAssistant >= 0) headEnd = Math.min(headEnd, groupStartContaining(groups, lastAssistant));
        headEnd = adjustHeadEndToPreserveToolPairs(messages, headEnd, messages.size());
        if (headEnd >= messages.size() - 1) return null;

        int tailStart = findTailStart(messages, groups, budget, headEnd);
        if (lastUser >= 0 && lastUser < tailStart) {
            tailStart = Math.min(tailStart, groupStartContaining(groups, lastUser));
        }
        if (lastAssistant >= 0 && lastAssistant < tailStart) {
            tailStart = Math.min(tailStart, groupStartContaining(groups, lastAssistant));
        }
        tailStart = alignBoundaryForward(messages, tailStart);
        headEnd = Math.min(headEnd, tailStart);
        if (headEnd >= tailStart || headEnd >= messages.size()) return null;

        return new Window(new ArrayList<>(messages.subList(0, headEnd)),
                new ArrayList<>(messages.subList(headEnd, tailStart)),
                new ArrayList<>(messages.subList(tailStart, messages.size())),
                previousSummary);
    }

    private int headEndForProtect(List<LlmMessage> messages, int wanted) {
        if (wanted <= 0) return 0;
        int seen = 0;
        int end = 0;
        for (int i = 0; i < messages.size(); i++) {
            LlmMessage message = messages.get(i);
            end = i + 1;
            if (message != null && message.getRole() != LlmMessageRole.SYSTEM) seen++;
            if (seen >= wanted) return end;
        }
        return end;
    }

    /** 从尾部按 token 预算回切，组边界不拆工具对；至少给 middle 留一条消息。 */
    private int findTailStart(List<LlmMessage> messages, List<Group> groups,
                              WorkingMemoryCompactionBudget budget, int headEnd) {
        int n = messages.size();
        if (n <= headEnd + 1) return n;
        int minTokens = Math.max(0, budget.keepMinTokens());
        int minText = Math.max(0, budget.keepMinTextMessages());
        int maxTokens = budget.keepMaxTokens() > 0 ? budget.keepMaxTokens() : Integer.MAX_VALUE;
        int protectLast = Math.max(0, Math.min(budget.protectLastN(), 8));
        int target = (int) Math.ceil(Math.max(0d, budget.summaryTargetRatio()) * budget.threshold());
        int preferred = Math.max(minTokens, Math.min(Math.max(target, minTokens), maxTokens));

        int availableForTail = Math.max(0, n - headEnd - 1);
        int minTailMessages = Math.min(protectLast, availableForTail);
        int tailStart = n;
        int tokens = 0;
        int textMessages = 0;
        int messageCount = 0;
        for (int g = groups.size() - 1; g >= 0; g--) {
            Group group = groups.get(g);
            if (group.start <= headEnd) break;
            int add = estimateTokens(messages.subList(group.start, group.end));
            int addText = textMessagesIn(messages, group.start, group.end);
            int addCount = group.end - group.start;
            boolean floorSatisfied = tokens >= minTokens && textMessages >= minText
                    && messageCount >= minTailMessages;
            if (floorSatisfied && messageCount > 0
                    && (tokens >= preferred || tokens + add > maxTokens)) {
                break;
            }
            tailStart = group.start;
            tokens += add;
            textMessages += addText;
            messageCount += addCount;
            if (group.start <= headEnd) break;
        }
        return Math.max(headEnd + 1, tailStart);
    }

    private int textMessagesIn(List<LlmMessage> messages, int start, int end) {
        int count = 0;
        for (int i = start; i < end; i++) if (isTextMessage(messages.get(i))) count++;
        return count;
    }

    /**
     * 组装压缩结果：移除旧摘要，按角色安全插入唯一摘要，合并 head/tail 同角色边界，最后 sanitize。
     * 摘要内容始终位于索引 0（必要时与首个 USER 文本合并）。
     */
    public List<LlmMessage> buildCompacted(Window window, String summary) {
        if (window == null) {
            return summary == null || summary.isBlank() ? List.of() : List.of(
                    LlmMessage.builder().role(LlmMessageRole.USER)
                            .content(WorkingMemoryCompactionPrompt.wrapSummaryForReinject(summary, false)).build());
        }
        List<LlmMessage> head = filterSummaryMessages(window.head());
        List<LlmMessage> tail = filterSummaryMessages(window.tail());
        mergeAdjacentRoleBoundary(head, tail);

        String latestUser = latestActionableUser(concat(head, tail));
        String body = WorkingMemoryCompactionPrompt.formatCompactSummary(summary);
        if (body.isBlank()) body = "Earlier conversation context was compacted.";
        body = WorkingMemoryCompactionPrompt.groundHistoricalTaskSnapshot(body, latestUser);
        String wrapped = WorkingMemoryCompactionPrompt.wrapSummaryForReinject(body, !tail.isEmpty());

        List<LlmMessage> result = new ArrayList<>();
        LlmMessage first = head.isEmpty() ? (tail.isEmpty() ? null : tail.get(0)) : head.get(0);
        if (first != null && first.getRole() == LlmMessageRole.USER) {
            LlmMessage merged = withContent(first, mergeSummaryWithUser(wrapped, first.getContent()));
            if (head.isEmpty()) tail.set(0, merged);
            else head.set(0, merged);
            result.addAll(head);
            result.addAll(tail);
        } else {
            result.add(LlmMessage.builder().role(LlmMessageRole.USER).content(wrapped).build());
            result.addAll(head);
            result.addAll(tail);
        }
        return sanitizeToolProtocol(result);
    }

    /** 摘要后仍超预算时按整组删除最旧历史；target 下限为 1，保留摘要/最新 USER/最近可见 ASSISTANT。 */
    public List<LlmMessage> dropOldestToFit(List<LlmMessage> messages, int targetTokens) {
        if (messages == null) return List.of();
        if (messages.isEmpty()) return List.of();
        int target = Math.max(1, targetTokens);
        List<LlmMessage> result = new ArrayList<>(messages);
        while (estimateTokens(result) > target) {
            List<Group> grouped = groups(result);
            int latestUser = latestUserIndex(result);
            int latestAssistant = latestVisibleAssistantIndex(result);
            Set<Integer> protectedStarts = new HashSet<>();
            for (Group group : grouped) {
                if (containsSummary(result, group)) protectedStarts.add(group.start);
                if (latestUser >= group.start && latestUser < group.end) protectedStarts.add(group.start);
                if (latestAssistant >= group.start && latestAssistant < group.end) protectedStarts.add(group.start);
            }
            Group removable = null;
            for (Group group : grouped) {
                if (protectedStarts.contains(group.start)) continue;
                removable = group;
                break;
            }
            if (removable == null) break;
            result.subList(removable.start, removable.end).clear();
        }
        return sanitizeToolProtocol(result);
    }

    /** 去除孤儿 TOOL、无结果 call、blank id 与空 assistant。 */
    public List<LlmMessage> sanitizeToolProtocol(List<LlmMessage> messages) {
        if (messages == null) return List.of();
        if (messages.isEmpty()) return List.of();
        Set<String> calls = new HashSet<>();
        Set<String> results = new HashSet<>();
        for (LlmMessage message : messages) {
            if (message == null) continue;
            if (message.getRole() == LlmMessageRole.ASSISTANT && message.getToolCalls() != null) {
                for (ToolCall call : message.getToolCalls()) {
                    if (call != null && notBlank(call.getId())) calls.add(call.getId());
                }
            } else if (message.getRole() == LlmMessageRole.TOOL && notBlank(message.getToolCallId())) {
                results.add(message.getToolCallId());
            }
        }
        List<LlmMessage> clean = new ArrayList<>();
        for (LlmMessage message : messages) {
            if (message == null) continue;
            if (message.getRole() == LlmMessageRole.TOOL) {
                if (!notBlank(message.getToolCallId()) || !calls.contains(message.getToolCallId())) continue;
                clean.add(message);
                continue;
            }
            if (message.getRole() == LlmMessageRole.ASSISTANT && message.getToolCalls() != null
                    && !message.getToolCalls().isEmpty()) {
                List<ToolCall> kept = new ArrayList<>();
                for (ToolCall call : message.getToolCalls()) {
                    if (call != null && notBlank(call.getId()) && results.contains(call.getId())) kept.add(call);
                }
                if (kept.size() != message.getToolCalls().size()) {
                    String content = message.getContent();
                    if ((content == null || content.isBlank()) && kept.isEmpty()) content = "(tool call removed)";
                    clean.add(LlmMessage.builder().role(message.getRole()).content(content)
                            .toolCallId(message.getToolCallId()).toolCalls(kept)
                            .metadata(message.getMetadata()).build());
                    continue;
                }
            }
            if (message.getRole() == LlmMessageRole.ASSISTANT
                    && (message.getContent() == null || message.getContent().isBlank())
                    && (message.getToolCalls() == null || message.getToolCalls().isEmpty())) {
                clean.add(LlmMessage.builder().role(LlmMessageRole.ASSISTANT)
                        .content("(empty assistant message)").toolCallId(message.getToolCallId())
                        .toolCalls(message.getToolCalls()).metadata(message.getMetadata()).build());
                continue;
            }
            clean.add(message);
        }
        return clean;
    }

    public boolean isSummary(LlmMessage message) {
        return message != null && WorkingMemoryCompactionPrompt.isSummaryContent(message.getContent());
    }

    public boolean isSummaryMessage(LlmMessage message) {
        return isSummary(message);
    }

    /** 在有限前缀内识别旧摘要，不限于索引 0。 */
    public int findPreviousSummary(List<LlmMessage> messages) {
        if (messages == null || messages.isEmpty()) return -1;
        int limit = Math.min(messages.size(), SUMMARY_PREFIX_SCAN_LIMIT);
        for (int i = 0; i < limit; i++) {
            if (isSummary(messages.get(i))) return i;
        }
        return -1;
    }

    /** 旧摘要 unwrap 后的正文；没有旧摘要返回 null。 */
    public String previousSummaryBody(List<LlmMessage> messages) {
        int index = findPreviousSummary(messages);
        return index < 0 ? null : WorkingMemoryCompactionPrompt.unwrapSummary(messages.get(index).getContent());
    }

    public String latestActionableUser(List<LlmMessage> messages) {
        if (messages == null || messages.isEmpty()) return "";
        for (int i = messages.size() - 1; i >= 0; i--) {
            LlmMessage message = messages.get(i);
            if (message != null && message.getRole() == LlmMessageRole.USER
                    && notBlank(message.getContent()) && !isSummary(message)) {
                return message.getContent();
            }
        }
        return "";
    }

    /** 兼容旧签名：按剩余字符额度截断。 */
    public String serialize(List<LlmMessage> messages, int maxChars) {
        if (messages == null || messages.isEmpty() || maxChars <= 0) return "";
        StringBuilder text = new StringBuilder();
        for (LlmMessage message : messages) {
            if (message == null || text.length() >= maxChars) break;
            String label = "[" + message.getRole() + "] ";
            text.append(label, 0, Math.min(label.length(), maxChars - text.length()));
            if (text.length() >= maxChars) break;
            String content = message.getContent() == null ? "" : message.getContent();
            text.append(content, 0, Math.min(content.length(), Math.min(4000, maxChars - text.length())));
            if (text.length() < maxChars) text.append('\n');
        }
        return text.toString();
    }

    /** 摘要输入序列化：单条 head+tail 截断，整体再按 summaryInputMaxChars 保留 head/tail。 */
    public String serializeForSummarizer(List<LlmMessage> messages, WorkingMemoryCompactionBudget budget) {
        if (messages == null || messages.isEmpty() || budget == null) return "";
        int contentMax = Math.max(1, budget.contentMaxChars());
        int headChars = Math.max(0, budget.contentHeadChars());
        int tailChars = Math.max(0, budget.contentTailChars());
        StringBuilder all = new StringBuilder();
        for (LlmMessage message : messages) {
            if (message == null || message.getRole() == LlmMessageRole.SYSTEM) continue;
            String label = message.getRole() == LlmMessageRole.TOOL
                    ? "[TOOL RESULT " + defaultString(message.getToolCallId()) + "]: "
                    : "[" + message.getRole() + "]: ";
            StringBuilder text = new StringBuilder(defaultString(message.getContent()));
            if (message.getRole() == LlmMessageRole.ASSISTANT && message.getToolCalls() != null) {
                for (ToolCall call : message.getToolCalls()) {
                    if (call == null || call.getFunction() == null) continue;
                    int argLimit = Math.max(64, contentMax / 2);
                    String args = defaultString(call.getFunction().getArguments());
                    text.append(" [tool ").append(defaultString(call.getFunction().getName())).append(" args=")
                            .append(args.length() > argLimit
                                    ? args.substring(0, argLimit) + "...[truncated]"
                                    : args)
                            .append(']');
                }
            }
            String body = text.toString();
            if (body.length() > contentMax) {
                int head = Math.min(headChars, body.length());
                int tail = Math.min(tailChars, Math.max(0, body.length() - head));
                body = body.substring(0, head) + TRUNCATED_MARKER
                        + (tail > 0 ? body.substring(body.length() - tail) : "");
                if (body.length() > contentMax) body = body.substring(0, contentMax);
            }
            all.append(label).append(body).append('\n');
        }
        int limit = Math.max(1, budget.summaryInputMaxChars());
        if (all.length() <= limit) return all.toString().trim();
        if (limit <= MIDDLE_OMITTED_MARKER.length()) return all.substring(0, limit);
        int tail = Math.min(limit / 3, all.length());
        int head = Math.max(0, limit - tail - MIDDLE_OMITTED_MARKER.length());
        return all.substring(0, head) + MIDDLE_OMITTED_MARKER + all.substring(all.length() - tail);
    }

    /** 本地降级摘要：十段结构，并 ground 最新用户任务。 */
    public String buildStaticFallbackSummary(List<LlmMessage> middle, String previousSummary, String latestUser) {
        return buildStaticFallbackSummary(middle, previousSummary, latestUser,
                WorkingMemoryCompactionBudget.defaults());
    }

    public String buildStaticFallbackSummary(List<LlmMessage> middle, String previousSummary,
                                             String latestUser, WorkingMemoryCompactionBudget budget) {
        String latest = latestUser == null || latestUser.isBlank() ? "Earlier conversation context" : latestUser;
        String goal = previousSummary == null || previousSummary.isBlank()
                ? "Continue the active task." : previousSummary;
        StringBuilder out = new StringBuilder();
        out.append("## Historical Task Snapshot\n").append(latest).append('\n');
        out.append("## Goal\n").append(goal).append('\n');
        out.append("## Constraints & Preferences\nPreserve user requirements and existing behavior.\n");
        out.append("## Completed Actions\n")
                .append(serializeForSummarizer(middle, budget == null
                        ? WorkingMemoryCompactionBudget.defaults() : budget)).append('\n');
        out.append("## Active State\nContinue from the latest preserved messages.\n");
        out.append("## Blocked\nNone recorded.\n");
        out.append("## Key Decisions\nUse the available conversation facts.\n");
        out.append("## Resolved Questions\nNone recorded.\n");
        out.append("## Relevant Files\nSee checkpoint content.\n");
        out.append("## Critical Context\nEarlier turns were compacted.\n");
        return WorkingMemoryCompactionPrompt.groundHistoricalTaskSnapshot(out.toString().trim(), latest);
    }

    /**
     * 压缩请求自身 prompt-too-long 时，按 tool-safe 组边界丢掉最旧一段；无法再裁返回 null。
     */
    public List<LlmMessage> truncateHeadForCompactRetry(List<LlmMessage> messages) {
        if (messages == null || messages.size() <= 1) return null;
        List<Group> groups = groups(messages);
        if (groups.isEmpty()) return null;
        int cut = groups.get(0).end;
        if (cut >= messages.size()) cut = messages.size() - 1;
        if (cut <= 0) return null;
        return new ArrayList<>(messages.subList(cut, messages.size()));
    }

    /** 切点落在连续 TOOL 上时向前推到组外。 */
    public int alignBoundaryForward(List<LlmMessage> messages, int index) {
        if (messages == null || messages.isEmpty()) return 0;
        int i = Math.max(0, Math.min(index, messages.size()));
        while (i < messages.size() && messages.get(i) != null
                && messages.get(i).getRole() == LlmMessageRole.TOOL) {
            i++;
        }
        return i;
    }

    /** 保证 headEnd 不会把 assistant(tool_calls) 留在 head、对应 result 留在 middle。 */
    public int adjustHeadEndToPreserveToolPairs(List<LlmMessage> messages, int headEnd, int maxEnd) {
        if (messages == null || messages.isEmpty()) return 0;
        int limit = Math.max(0, Math.min(maxEnd, messages.size()));
        int end = Math.max(0, Math.min(headEnd, limit));
        while (end < limit && !openToolCallsInPrefix(messages, end).isEmpty()) end++;
        while (end > 0 && !openToolCallsInPrefix(messages, end).isEmpty()) end--;
        return end;
    }

    /** ASSISTANT 工具调用及紧随其后的 TOOL 结果共用一个不可拆分边界。 */
    private List<Group> groups(List<LlmMessage> messages) {
        List<Group> groups = new ArrayList<>();
        int index = 0;
        while (index < messages.size()) {
            int end = index + 1;
            LlmMessage current = messages.get(index);
            if (current != null && current.getRole() == LlmMessageRole.ASSISTANT
                    && current.getToolCalls() != null && !current.getToolCalls().isEmpty()) {
                Set<String> pending = new HashSet<>();
                for (ToolCall call : current.getToolCalls()) {
                    if (call != null && notBlank(call.getId())) pending.add(call.getId());
                }
                while (end < messages.size() && !pending.isEmpty()) {
                    LlmMessage next = messages.get(end);
                    if (next == null || next.getRole() != LlmMessageRole.TOOL) break;
                    pending.remove(next.getToolCallId());
                    end++;
                }
            }
            groups.add(new Group(index, end));
            index = end;
        }
        return groups;
    }

    private Set<String> openToolCallsInPrefix(List<LlmMessage> messages, int endExclusive) {
        Set<String> open = new HashSet<>();
        int end = Math.max(0, Math.min(endExclusive, messages.size()));
        for (int i = 0; i < end; i++) {
            LlmMessage message = messages.get(i);
            if (message == null) continue;
            if (message.getRole() == LlmMessageRole.ASSISTANT && message.getToolCalls() != null) {
                for (ToolCall call : message.getToolCalls()) {
                    if (call != null && notBlank(call.getId())) open.add(call.getId());
                }
            } else if (message.getRole() == LlmMessageRole.TOOL && notBlank(message.getToolCallId())) {
                open.remove(message.getToolCallId());
            }
        }
        return open;
    }

    private int groupStartContaining(List<Group> groups, int index) {
        for (Group group : groups) {
            if (index >= group.start && index < group.end) return group.start;
        }
        return Math.max(0, index);
    }

    private int latestUserIndex(List<LlmMessage> messages) {
        for (int i = messages.size() - 1; i >= 0; i--) {
            LlmMessage message = messages.get(i);
            if (message != null && message.getRole() == LlmMessageRole.USER
                    && notBlank(message.getContent()) && !isSummary(message)) return i;
        }
        return -1;
    }

    private int latestVisibleAssistantIndex(List<LlmMessage> messages) {
        for (int i = messages.size() - 1; i >= 0; i--) {
            if (isVisibleAssistant(messages.get(i))) return i;
        }
        return -1;
    }

    private boolean isVisibleAssistant(LlmMessage message) {
        return message != null && message.getRole() == LlmMessageRole.ASSISTANT
                && notBlank(message.getContent()) && !isSummary(message)
                && (message.getToolCalls() == null || message.getToolCalls().isEmpty());
    }

    private boolean isTextMessage(LlmMessage message) {
        if (message == null || message.getRole() == null || isSummary(message)) return false;
        if (message.getRole() == LlmMessageRole.USER) return notBlank(message.getContent());
        if (message.getRole() == LlmMessageRole.ASSISTANT) {
            return notBlank(message.getContent())
                    && (message.getToolCalls() == null || message.getToolCalls().isEmpty());
        }
        return false;
    }

    private List<LlmMessage> filterSummaryMessages(List<LlmMessage> messages) {
        List<LlmMessage> result = new ArrayList<>();
        if (messages == null) return result;
        for (LlmMessage message : messages) {
            if (message != null && !isSummary(message)) result.add(message);
        }
        return result;
    }

    /** head 末可见角色与 tail 首可见角色相同才 merge，避免严格 provider 拒绝连续同角色。 */
    private void mergeAdjacentRoleBoundary(List<LlmMessage> head, List<LlmMessage> tail) {
        int headIndex = lastVisibleIndex(head);
        int tailIndex = firstVisibleIndex(tail);
        if (headIndex < 0 || tailIndex < 0) return;
        LlmMessage headMessage = head.get(headIndex);
        LlmMessage tailMessage = tail.get(tailIndex);
        if (headMessage.getRole() != tailMessage.getRole()) return;
        if (tailMessage.getRole() == LlmMessageRole.USER) {
            // 保留最新用户任务在 tail：把 head 的旧用户文本并入 tail 首条。
            tail.set(tailIndex, mergeContent(tailMessage, defaultString(headMessage.getContent()), true));
            head.remove(headIndex);
            return;
        }
        if (tailMessage.getToolCalls() != null && !tailMessage.getToolCalls().isEmpty()) {
            tail.set(tailIndex, mergeContent(tailMessage, defaultString(headMessage.getContent()), true));
            if (headMessage.getToolCalls() == null || headMessage.getToolCalls().isEmpty()) head.remove(headIndex);
            return;
        }
        head.set(headIndex, mergeContent(headMessage, defaultString(tailMessage.getContent()), false));
        tail.remove(tailIndex);
    }

    private int lastVisibleIndex(List<LlmMessage> messages) {
        for (int i = messages.size() - 1; i >= 0; i--) {
            LlmMessage message = messages.get(i);
            if (message != null && (message.getRole() == LlmMessageRole.USER
                    || isVisibleAssistant(message))) return i;
        }
        return -1;
    }

    private int firstVisibleIndex(List<LlmMessage> messages) {
        for (int i = 0; i < messages.size(); i++) {
            LlmMessage message = messages.get(i);
            if (message != null && (message.getRole() == LlmMessageRole.USER
                    || isVisibleAssistant(message))) return i;
        }
        return -1;
    }

    private boolean containsSummary(List<LlmMessage> messages, Group group) {
        for (int i = group.start; i < group.end; i++) if (isSummary(messages.get(i))) return true;
        return false;
    }

    /**
     * 摘要与首个 USER 合并时把原文放到 END_MARKER 之前，保证下一轮 unwrap 不会丢掉用户任务；
     * 同时消息仍以 SUMMARY_PREFIX 开头，保持摘要唯一且位于索引 0。
     */
    private String mergeSummaryWithUser(String wrapped, String userText) {
        String text = defaultString(userText);
        if (text.isBlank()) return wrapped;
        String block = "\n\n## Current User Message\n" + text + "\n\n";
        int end = wrapped.lastIndexOf(WorkingMemoryCompactionPrompt.END_MARKER);
        if (end < 0) end = wrapped.lastIndexOf(WorkingMemoryCompactionPrompt.ALT_END_MARKER);
        return end < 0 ? wrapped + block : wrapped.substring(0, end) + block + wrapped.substring(end);
    }

    private LlmMessage withContent(LlmMessage base, String content) {
        return LlmMessage.builder().role(base.getRole()).content(content)
                .toolCallId(base.getToolCallId()).toolCalls(base.getToolCalls())
                .metadata(base.getMetadata()).build();
    }

    private LlmMessage mergeContent(LlmMessage base, String extra, boolean extraFirst) {
        String merged = extraFirst
                ? defaultString(extra) + "\n\n" + defaultString(base.getContent())
                : defaultString(base.getContent()) + "\n\n" + defaultString(extra);
        return LlmMessage.builder().role(base.getRole()).content(merged)
                .toolCallId(base.getToolCallId()).toolCalls(base.getToolCalls())
                .metadata(base.getMetadata()).build();
    }

    private LlmMessage copyWithContent(LlmMessage old, String content) {
        return LlmMessage.builder().role(old.getRole()).content(content)
                .toolCallId(old.getToolCallId()).toolCalls(old.getToolCalls())
                .metadata(old.getMetadata()).build();
    }

    private List<LlmMessage> concat(List<LlmMessage> first, List<LlmMessage> second) {
        List<LlmMessage> result = new ArrayList<>(first == null ? List.of() : first);
        if (second != null) result.addAll(second);
        return result;
    }

    private static boolean notBlank(String value) {
        return value != null && !value.isBlank();
    }

    private static String defaultString(String value) {
        return value == null ? "" : value;
    }

    private record Group(int start, int end) {}

    /** 历史压缩窗口：头部保留、中段摘要、尾部原样保留、旧摘要正文。 */
    public record Window(List<LlmMessage> head, List<LlmMessage> middle,
                         List<LlmMessage> tail, String previousSummary) {}
}
