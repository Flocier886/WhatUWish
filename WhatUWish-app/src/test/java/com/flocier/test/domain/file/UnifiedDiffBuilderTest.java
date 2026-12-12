package com.flocier.test.domain.file;

import com.flocier.domain.agent.runtime.agent.tool.builtin.UnifiedDiffBuilder;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.Assert.*;

/**
 * unified diff 纯单测：真实行号、上下文、CRLF、末尾无换行与上限截断。
 */
public class UnifiedDiffBuilderTest {
    private static final Pattern HUNK = Pattern.compile("^@@ -(\\d+),(\\d+) \\+(\\d+),(\\d+) @@$");

    @Test
    public void singleReplacementUsesRealLineNumbersAndThreeContextLines() {
        String original = numbered(1, 10, "line");
        String updated = original.replace("line5", "changed");

        UnifiedDiffBuilder.Result result = UnifiedDiffBuilder.build("outputs/notes.txt", original, updated);

        assertTrue(result.hasDiff());
        assertEquals(1, result.addedLines());
        assertEquals(1, result.removedLines());
        assertFalse(result.truncated());
        assertTrue(result.diff().startsWith("--- a/outputs/notes.txt\n+++ b/outputs/notes.txt\n"));
        assertTrue(result.diff().contains("@@ -2,7 +2,7 @@"));
        assertTrue(result.diff().contains("-line5\n+changed\n"));
        assertTrue(result.diff().contains(" line2\n"));
        assertTrue(result.diff().contains(" line8\n"));
        assertParseable(result.diff());
    }

    @Test
    public void multipleSeparatedReplacementsProduceSeparateHunks() {
        StringBuilder before = new StringBuilder();
        StringBuilder after = new StringBuilder();
        for (int line = 1; line <= 30; line++) {
            String value = "line" + line;
            before.append(value).append('\n');
            after.append(line == 3 || line == 20 ? "changed" + line : value).append('\n');
        }

        UnifiedDiffBuilder.Result result = UnifiedDiffBuilder.build("a.txt", before.toString(), after.toString());

        assertEquals(2, result.addedLines());
        assertEquals(2, result.removedLines());
        List<long[]> starts = hunkStarts(result.diff());
        assertEquals(2, starts.size());
        assertEquals(1, starts.get(0)[0]);
        assertEquals(17, starts.get(1)[0]);
        assertParseable(result.diff());
    }

    @Test
    public void replaceAllMatchesAreAllReflected() {
        String original = numbered(1, 40, "line");
        StringBuilder updated = new StringBuilder();
        for (int line = 1; line <= 40; line++) {
            updated.append(line % 7 == 0 ? "changed" + line : "line" + line).append('\n');
        }

        UnifiedDiffBuilder.Result result =
                UnifiedDiffBuilder.build("outputs/all.txt", original, updated.toString());

        long expected = 5; // 7,14,21,28,35
        assertEquals(expected, result.addedLines());
        assertEquals(expected, result.removedLines());
        assertParseable(result.diff());
    }

    @Test
    public void crlfContentKeepsLineNumbersAndByteFaithfulLines() {
        String original = "alpha\r\nbravo\r\ncharlie\r\ndelta\r\n";
        String updated = original.replace("charlie", "CHARLIE");

        UnifiedDiffBuilder.Result result = UnifiedDiffBuilder.build("crlf.txt", original, updated);

        assertEquals(1, result.addedLines());
        assertEquals(1, result.removedLines());
        assertTrue(result.diff().contains("@@ -1,4 +1,4 @@"));
        assertTrue(result.diff().contains("-charlie\r\n"));
        assertTrue(result.diff().contains("+CHARLIE\r\n"));
        assertParseable(result.diff());
    }

    @Test
    public void missingTrailingNewlineIsMarkedOnBothSides() {
        String original = "a\nb\nc";
        String updated = "a\nb\nC";

        UnifiedDiffBuilder.Result result = UnifiedDiffBuilder.build("tail.txt", original, updated);

        assertEquals(1, result.addedLines());
        assertEquals(1, result.removedLines());
        assertTrue(result.diff().contains("\\ No newline at end of file"));
        assertEquals(2, occurrences(result.diff(), "\\ No newline at end of file"));
        assertParseable(result.diff());
    }

    @Test
    public void addingTrailingNewlineChangesTheLastLine() {
        String original = "a\nb";
        String updated = "a\nb\n";

        UnifiedDiffBuilder.Result result = UnifiedDiffBuilder.build("tail2.txt", original, updated);

        assertEquals(1, result.addedLines());
        assertEquals(1, result.removedLines());
        assertTrue(result.diff().contains("-b\n\\ No newline at end of file\n"));
        assertParseable(result.diff());
    }

    @Test
    public void unchangedContentReturnsEmptyDiff() {
        UnifiedDiffBuilder.Result result = UnifiedDiffBuilder.build("same.txt", "same\n", "same\n");

        assertFalse(result.hasDiff());
        assertEquals(0, result.addedLines());
        assertEquals(0, result.removedLines());
        assertFalse(result.truncated());
    }

    @Test
    public void oversizedDiffIsTruncatedButCountsStayComplete() {
        StringBuilder before = new StringBuilder();
        StringBuilder after = new StringBuilder();
        for (int line = 0; line < 400; line++) {
            before.append("before-").append(line).append('-').append("x".repeat(260)).append('\n');
            after.append("after-").append(line).append('-').append("y".repeat(260)).append('\n');
        }

        UnifiedDiffBuilder.Result result =
                UnifiedDiffBuilder.build("outputs/huge.txt", before.toString(), after.toString());

        assertTrue(result.truncated());
        assertEquals(400, result.addedLines());
        assertEquals(400, result.removedLines());
        assertTrue(result.diff().length() <= UnifiedDiffBuilder.MAX_DIFF_CHARS);
        assertTrue(result.diff().startsWith("--- a/outputs/huge.txt\n+++ b/outputs/huge.txt\n"));
    }

    @Test
    public void hunkCountIsCappedAtFifty() {
        StringBuilder before = new StringBuilder();
        StringBuilder after = new StringBuilder();
        for (int block = 0; block < 60; block++) {
            for (int keep = 0; keep < 5; keep++) {
                before.append("keep-").append(block).append('-').append(keep).append('\n');
                after.append("keep-").append(block).append('-').append(keep).append('\n');
            }
            before.append("old-").append(block).append('\n');
            after.append("new-").append(block).append('\n');
            for (int keep = 0; keep < 5; keep++) {
                before.append("tail-").append(block).append('-').append(keep).append('\n');
                after.append("tail-").append(block).append('-').append(keep).append('\n');
            }
        }

        UnifiedDiffBuilder.Result result =
                UnifiedDiffBuilder.build("outputs/many.txt", before.toString(), after.toString());

        assertTrue(result.truncated());
        assertEquals(60, result.addedLines());
        assertEquals(60, result.removedLines());
        assertEquals(UnifiedDiffBuilder.MAX_HUNKS, hunkStarts(result.diff()).size());
    }

    @Test
    public void lineCountDistinguishesEmptyFileAndTrailingNewline() {
        assertEquals(0, UnifiedDiffBuilder.lineCount(""));
        assertEquals(1, UnifiedDiffBuilder.lineCount("a"));
        assertEquals(1, UnifiedDiffBuilder.lineCount("a\n"));
        assertEquals(2, UnifiedDiffBuilder.lineCount("a\nb"));
        assertEquals(1, UnifiedDiffBuilder.lineCount("\n"));
    }

    // ------------------------------------------------------------------ helpers

    private static String numbered(int from, int to, String prefix) {
        StringBuilder text = new StringBuilder();
        for (int line = from; line <= to; line++) text.append(prefix).append(line).append('\n');
        return text.toString();
    }

    private static int occurrences(String text, String needle) {
        int count = 0;
        for (int index = text.indexOf(needle); index >= 0; index = text.indexOf(needle, index + needle.length())) {
            count++;
        }
        return count;
    }

    private static List<long[]> hunkStarts(String diff) {
        List<long[]> starts = new ArrayList<>();
        for (String line : diff.split("\n", -1)) {
            Matcher matcher = HUNK.matcher(line.endsWith("\r") ? line.substring(0, line.length() - 1) : line);
            if (matcher.matches()) {
                starts.add(new long[]{Long.parseLong(matcher.group(1)), Long.parseLong(matcher.group(3))});
            }
        }
        return starts;
    }

    /**
     * 严格按 unified diff 语法消费 hunk 计数；任何头/正文不一致都会失败。
     * 这等价于标准解析器对 hunk 自洽性的最低要求，避免测试只做字符串包含。
     */
    private static void assertParseable(String diff) {
        assertNotNull(diff);
        String[] lines = diff.split("\n", -1);
        assertTrue("缺少 --- 头", lines.length > 0 && lines[0].startsWith("--- a/"));
        assertTrue("缺少 +++ 头", lines.length > 1 && lines[1].startsWith("+++ b/"));
        int index = 2;
        int hunks = 0;
        while (index < lines.length) {
            String line = lines[index];
            if (line.isEmpty()) {
                index++;
                continue;
            }
            String normalized = line.endsWith("\r") ? line.substring(0, line.length() - 1) : line;
            Matcher matcher = HUNK.matcher(normalized);
            assertTrue("非法行（应以 hunk 头开始）: " + normalized, matcher.matches());
            long oldRemaining = Long.parseLong(matcher.group(2));
            long newRemaining = Long.parseLong(matcher.group(4));
            index++;
            while (oldRemaining > 0 || newRemaining > 0) {
                assertTrue("hunk 正文不足", index < lines.length);
                String body = lines[index];
                String plain = body.endsWith("\r") ? body.substring(0, body.length() - 1) : body;
                if (plain.startsWith("\\ No newline at end of file")) {
                    index++;
                    continue;
                }
                char kind = plain.isEmpty() ? ' ' : plain.charAt(0);
                if (kind == ' ') {
                    oldRemaining--;
                    newRemaining--;
                } else if (kind == '-') {
                    oldRemaining--;
                } else if (kind == '+') {
                    newRemaining--;
                } else {
                    fail("非法 hunk 正文行: " + plain);
                }
                assertTrue("hunk 计数越界", oldRemaining >= 0 && newRemaining >= 0);
                index++;
            }
            // 计数归零后仍可能紧跟 "\ No newline at end of file"，它不是正文行。
            while (index < lines.length) {
                String trailing = lines[index];
                String plain = trailing.endsWith("\r")
                        ? trailing.substring(0, trailing.length() - 1) : trailing;
                if (!plain.startsWith("\\ No newline at end of file")) break;
                index++;
            }
            hunks++;
        }
        assertTrue("diff 未产生任何 hunk", hunks > 0);
    }
}
