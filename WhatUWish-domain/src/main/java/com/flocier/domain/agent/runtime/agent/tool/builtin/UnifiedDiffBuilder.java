package com.flocier.domain.agent.runtime.agent.tool.builtin;

import java.util.ArrayList;
import java.util.List;

/**
 * 把「替换前全文」与「替换后全文」转成标准 unified diff。
 *
 * <p>本实现不依赖 JGit，也不猜测行号：diff 直接对两版完整文本做行级比较，
 * 因此 {@code replaceAll}、多处替换、CRLF、末尾无换行都会落在真实文件行号上。</p>
 *
 * <p>输出顺序与标准 unified diff 一致：
 * <ul>
 *   <li>每个 hunk 前后各保留 {@link #CONTEXT_LINES} 行上下文；</li>
 *   <li>相邻变更之间的未改动行不超过 {@link #HUNK_MERGE_GAP} 时合并为一个 hunk；</li>
 *   <li>最多 {@link #MAX_HUNKS} 个 hunk、{@link #MAX_DIFF_CHARS} 字符；</li>
 *   <li>超出只截断文本，{@code addedLines/removedLines} 仍按完整变更统计。</li>
 * </ul>
 * 本类只负责展示事实，不写文件、不抛业务异常；无法计算时退回粗粒度整段替换。
 */
public final class UnifiedDiffBuilder {

    /** 上下文行数（git 默认 3 行）。 */
    public static final int CONTEXT_LINES = 3;

    /** 相邻变更之间未改动行数 ≤ 该值时并入同一个 hunk（2 × 上下文）。 */
    public static final int HUNK_MERGE_GAP = CONTEXT_LINES * 2;

    /** 最多输出的 hunk 数。 */
    public static final int MAX_HUNKS = 50;

    /** diff 字符串最大字符数。 */
    public static final int MAX_DIFF_CHARS = 120_000;

    /** 行级 LCS 的单边行数上限；超过后退回粗粒度整段替换。 */
    private static final int MAX_LCS_LINES = 3_000;

    /** 行级 LCS 的单元格上限；避免超大文件把内存打满。 */
    private static final long MAX_LCS_CELLS = 4_000_000L;

    private UnifiedDiffBuilder() {
    }

    /**
     * 构建两版完整文本之间的 unified diff。
     *
     * @param path     展示用相对路径，写入 {@code a/}、{@code b/} 前缀；不写绝对路径
     * @param original 变更前完整文本
     * @param updated  变更后完整文本
     * @return diff 与增删行数；两版相同或无有效行时返回空 diff
     */
    public static Result build(String path, String original, String updated) {
        String before = original == null ? "" : original;
        String after = updated == null ? "" : updated;
        if (before.equals(after)) {
            return new Result("", 0, 0, false);
        }
        List<String> oldLines = splitLines(before);
        List<String> newLines = splitLines(after);

        List<Op> ops = buildOps(oldLines, newLines, before.endsWith("\n"), after.endsWith("\n"));
        int added = 0;
        int removed = 0;
        for (Op op : ops) {
            if (op.kind == '+') added++;
            else if (op.kind == '-') removed++;
        }
        if (added == 0 && removed == 0) {
            return new Result("", 0, 0, false);
        }

        List<Hunk> hunks = buildHunks(ops, oldLines, newLines, before.endsWith("\n"), after.endsWith("\n"));
        Serialized serialized = serialize(safePath(path), hunks);
        return new Result(serialized.text, added, removed, serialized.truncated);
    }

    /** 新建文件时用于表达规模，不参与 diff。 */
    public static int lineCount(String text) {
        if (text == null || text.isEmpty()) {
            return 0;
        }
        int lines = 1;
        for (int index = 0; index < text.length(); index++) {
            if (text.charAt(index) == '\n') lines++;
        }
        return text.endsWith("\n") ? lines - 1 : lines;
    }

    /** unified diff 与真实增删行数；{@code truncated=true} 表示文本被上限截断。 */
    public record Result(String diff, int addedLines, int removedLines, boolean truncated) {
        public boolean hasDiff() {
            return diff != null && !diff.isEmpty();
        }
    }

    private record Op(char kind, String text, int oldIndex, int newIndex) {
        boolean changed() {
            return kind == '-' || kind == '+';
        }
    }

    private record Hunk(int oldStart, int oldCount, int newStart, int newCount,
                        List<BodyLine> body) {
        String render() {
            StringBuilder text = new StringBuilder();
            text.append("@@ -").append(oldStart).append(',').append(oldCount)
                    .append(" +").append(newStart).append(',').append(newCount).append(" @@\n");
            for (BodyLine line : body) text.append(line.render);
            return text.toString();
        }

        /** 截断 hunk 正文后按实际保留行重算头，保持可解析。 */
        String renderPartial(int keep) {
            List<BodyLine> kept = body.subList(0, Math.max(0, Math.min(keep, body.size())));
            int oldCount = 0;
            int newCount = 0;
            StringBuilder text = new StringBuilder();
            for (BodyLine line : kept) {
                if (line.kind != '+') oldCount++;
                if (line.kind != '-') newCount++;
                text.append(line.render);
            }
            return "@@ -" + oldStart + "," + oldCount + " +" + newStart + "," + newCount + " @@\n" + text;
        }

        int oldConsumed(int keep) {
            int count = 0;
            for (int index = 0; index < Math.min(keep, body.size()); index++) {
                if (body.get(index).kind != '+') count++;
            }
            return count;
        }

        int newConsumed(int keep) {
            int count = 0;
            for (int index = 0; index < Math.min(keep, body.size()); index++) {
                if (body.get(index).kind != '-') count++;
            }
            return count;
        }
    }

    private record BodyLine(char kind, String render) {
    }

    private record Serialized(String text, boolean truncated) {
    }

    // ------------------------------------------------------------------ 行级 diff

    private static List<Op> buildOps(List<String> oldLines, List<String> newLines,
                                     boolean oldEndsWithNewline, boolean newEndsWithNewline) {
        int oldSize = oldLines.size();
        int newSize = newLines.size();
        int prefix = 0;
        while (prefix < oldSize && prefix < newSize
                && sameLine(oldLines, newLines, prefix, prefix, oldEndsWithNewline, newEndsWithNewline)) {
            prefix++;
        }
        int suffix = 0;
        while (suffix < oldSize - prefix && suffix < newSize - prefix
                && sameLine(oldLines, newLines, oldSize - 1 - suffix, newSize - 1 - suffix,
                oldEndsWithNewline, newEndsWithNewline)) {
            suffix++;
        }

        List<Op> ops = new ArrayList<>(oldSize + newSize);
        for (int index = 0; index < prefix; index++) {
            ops.add(new Op(' ', oldLines.get(index), index, index));
        }

        int oldMiddleStart = prefix;
        int oldMiddleEnd = oldSize - suffix;
        int newMiddleStart = prefix;
        int newMiddleEnd = newSize - suffix;
        long oldMiddle = oldMiddleEnd - oldMiddleStart;
        long newMiddle = newMiddleEnd - newMiddleStart;
        if (oldMiddle == 0) {
            for (int index = newMiddleStart; index < newMiddleEnd; index++) {
                ops.add(new Op('+', newLines.get(index), -1, index));
            }
        } else if (newMiddle == 0) {
            for (int index = oldMiddleStart; index < oldMiddleEnd; index++) {
                ops.add(new Op('-', oldLines.get(index), index, -1));
            }
        } else if (oldMiddle <= MAX_LCS_LINES && newMiddle <= MAX_LCS_LINES
                && oldMiddle * newMiddle <= MAX_LCS_CELLS) {
            ops.addAll(diffMiddle(oldLines, newLines, oldMiddleStart, oldMiddleEnd,
                    newMiddleStart, newMiddleEnd, oldEndsWithNewline, newEndsWithNewline));
        } else {
            // 极端大范围变更：不猜测、不做不可控的 O(n·m)；按整段删除再新增输出，
            // 行号仍真实，只是 diff 不是最小化结果。
            for (int index = oldMiddleStart; index < oldMiddleEnd; index++) {
                ops.add(new Op('-', oldLines.get(index), index, -1));
            }
            for (int index = newMiddleStart; index < newMiddleEnd; index++) {
                ops.add(new Op('+', newLines.get(index), -1, index));
            }
        }

        for (int offset = 0; offset < suffix; offset++) {
            int oldIndex = oldSize - suffix + offset;
            int newIndex = newSize - suffix + offset;
            ops.add(new Op(' ', oldLines.get(oldIndex), oldIndex, newIndex));
        }
        return ops;
    }

    private static List<Op> diffMiddle(List<String> oldLines, List<String> newLines,
                                       int oldStart, int oldEnd, int newStart, int newEnd,
                                       boolean oldEndsWithNewline, boolean newEndsWithNewline) {
        int rows = oldEnd - oldStart;
        int columns = newEnd - newStart;
        int[][] lcs = new int[rows + 1][columns + 1];
        for (int i = rows - 1; i >= 0; i--) {
            for (int j = columns - 1; j >= 0; j--) {
                if (sameLine(oldLines, newLines, oldStart + i, newStart + j,
                        oldEndsWithNewline, newEndsWithNewline)) {
                    lcs[i][j] = lcs[i + 1][j + 1] + 1;
                } else {
                    lcs[i][j] = Math.max(lcs[i + 1][j], lcs[i][j + 1]);
                }
            }
        }

        List<Op> ops = new ArrayList<>(rows + columns);
        int i = 0;
        int j = 0;
        while (i < rows && j < columns) {
            if (sameLine(oldLines, newLines, oldStart + i, newStart + j,
                    oldEndsWithNewline, newEndsWithNewline)) {
                ops.add(new Op(' ', oldLines.get(oldStart + i), oldStart + i, newStart + j));
                i++;
                j++;
            } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
                ops.add(new Op('-', oldLines.get(oldStart + i), oldStart + i, -1));
                i++;
            } else {
                ops.add(new Op('+', newLines.get(newStart + j), -1, newStart + j));
                j++;
            }
        }
        while (i < rows) {
            ops.add(new Op('-', oldLines.get(oldStart + i), oldStart + i, -1));
            i++;
        }
        while (j < columns) {
            ops.add(new Op('+', newLines.get(newStart + j), -1, newStart + j));
            j++;
        }
        return ops;
    }

    /** 行相等：除文本外，还要区分布局上的「是否有换行」。 */
    private static boolean sameLine(List<String> oldLines, List<String> newLines,
                                    int oldIndex, int newIndex,
                                    boolean oldEndsWithNewline, boolean newEndsWithNewline) {
        if (!oldLines.get(oldIndex).equals(newLines.get(newIndex))) {
            return false;
        }
        boolean oldTerminated = oldIndex < oldLines.size() - 1 || oldEndsWithNewline;
        boolean newTerminated = newIndex < newLines.size() - 1 || newEndsWithNewline;
        return oldTerminated == newTerminated;
    }

    // ------------------------------------------------------------------ hunk 组装

    private static List<Hunk> buildHunks(List<Op> ops, List<String> oldLines, List<String> newLines,
                                         boolean oldEndsWithNewline, boolean newEndsWithNewline) {
        boolean[] included = new boolean[ops.size()];
        for (int index = 0; index < ops.size(); index++) {
            if (!ops.get(index).changed()) continue;
            int from = Math.max(0, index - CONTEXT_LINES);
            int to = Math.min(ops.size() - 1, index + CONTEXT_LINES);
            for (int mark = from; mark <= to; mark++) included[mark] = true;
        }

        int[] oldBefore = new int[ops.size() + 1];
        int[] newBefore = new int[ops.size() + 1];
        for (int index = 0; index < ops.size(); index++) {
            Op op = ops.get(index);
            oldBefore[index + 1] = oldBefore[index] + (op.kind == '+' ? 0 : 1);
            newBefore[index + 1] = newBefore[index] + (op.kind == '-' ? 0 : 1);
        }

        List<Hunk> hunks = new ArrayList<>();
        int index = 0;
        while (index < ops.size()) {
            if (!included[index]) {
                index++;
                continue;
            }
            int start = index;
            while (index < ops.size() && included[index]) index++;
            int end = index;

            int oldCount = oldBefore[end] - oldBefore[start];
            int newCount = newBefore[end] - newBefore[start];
            int oldStart = oldStart(ops, start, end, oldBefore);
            int newStart = newStart(ops, start, end, newBefore);
            List<BodyLine> body = new ArrayList<>(end - start);
            for (int cursor = start; cursor < end; cursor++) {
                Op op = ops.get(cursor);
                StringBuilder line = new StringBuilder(2 + op.text.length());
                line.append(op.kind).append(op.text).append('\n');
                if (op.kind != '+' && op.oldIndex == oldLines.size() - 1 && !oldEndsWithNewline) {
                    line.append("\\ No newline at end of file\n");
                } else if (op.kind != '-' && op.newIndex == newLines.size() - 1 && !newEndsWithNewline) {
                    line.append("\\ No newline at end of file\n");
                }
                body.add(new BodyLine(op.kind, line.toString()));
            }
            hunks.add(new Hunk(oldStart, oldCount, newStart, newCount, body));
        }
        return hunks;
    }

    /** hunk 首行旧行号；纯新增时用「插入点前一旧行号」（文件开头为 0）。 */
    private static int oldStart(List<Op> ops, int start, int end, int[] oldBefore) {
        for (int index = start; index < end; index++) {
            if (ops.get(index).kind != '+') return oldBefore[index] + 1;
        }
        return oldBefore[end];
    }

    private static int newStart(List<Op> ops, int start, int end, int[] newBefore) {
        for (int index = start; index < end; index++) {
            if (ops.get(index).kind != '-') return newBefore[index] + 1;
        }
        return newBefore[end];
    }

    // ------------------------------------------------------------------ 序列化与截断

    private static Serialized serialize(String path, List<Hunk> hunks) {
        String header = "--- a/" + path + "\n+++ b/" + path + "\n";
        if (hunks.isEmpty()) return new Serialized("", false);

        List<String> parts = new ArrayList<>();
        int chars = header.length();
        boolean truncated = false;
        for (int index = 0; index < hunks.size(); index++) {
            if (parts.size() >= MAX_HUNKS) {
                truncated = true;
                break;
            }
            Hunk hunk = hunks.get(index);
            String text = hunk.render();
            if (chars + text.length() <= MAX_DIFF_CHARS) {
                parts.add(text);
                chars += text.length();
                continue;
            }
            // 单个 hunk 已超上限：按行截断，并按实际保留行重算 hunk 头。
            int headerBound = hunkHeaderBound(hunk);
            int available = MAX_DIFF_CHARS - chars - headerBound;
            List<BodyLine> body = hunk.body();
            int keep = 0;
            int used = 0;
            while (keep < body.size() && used + body.get(keep).render.length() <= available) {
                used += body.get(keep).render.length();
                keep++;
            }
            if (keep > 0) {
                parts.add(hunk.renderPartial(keep));
            }
            truncated = true;
            break;
        }

        int omitted = hunks.size() - parts.size();
        if (omitted > 0 && !parts.isEmpty()) {
            // 说明行放在最后一个 hunk 内部并作为上下文行同步计数，保持 hunk 自洽。
            int last = parts.size() - 1;
            Hunk hunk = hunks.get(last);
            int keep = hunk.body().size();
            // 只有当最后一条是完整 hunk 时才追加说明；截断 hunk 自身已声明截断。
            if (hunk.oldConsumed(keep) == hunk.oldCount && hunk.newConsumed(keep) == hunk.newCount) {
                String note = " ... (" + omitted + " more hunks omitted)\n";
                String rewritten = "@@ -" + hunk.oldStart + "," + (hunk.oldCount + 1)
                        + " +" + hunk.newStart + "," + (hunk.newCount + 1) + " @@\n"
                        + bodyText(hunk) + note;
                if (chars - parts.get(last).length() + rewritten.length() <= MAX_DIFF_CHARS) {
                    parts.set(last, rewritten);
                }
            }
        }
        return new Serialized(header + String.join("", parts), truncated);
    }

    /** 截断时按最大行数估算 hunk 头长度，确保最终文本不超过硬上限。 */
    private static int hunkHeaderBound(Hunk hunk) {
        return ("@@ -" + hunk.oldStart + "," + hunk.body.size()
                + " +" + hunk.newStart + "," + hunk.body.size() + " @@\n").length();
    }

    private static String bodyText(Hunk hunk) {
        StringBuilder text = new StringBuilder();
        for (BodyLine line : hunk.body()) text.append(line.render);
        return text.toString();
    }

    // ------------------------------------------------------------------ 文本工具

    private static List<String> splitLines(String content) {
        List<String> lines = new ArrayList<>();
        if (content == null || content.isEmpty()) {
            return lines;
        }
        int start = 0;
        for (int index = 0; index < content.length(); index++) {
            if (content.charAt(index) == '\n') {
                lines.add(content.substring(start, index));
                start = index + 1;
            }
        }
        if (start < content.length()) {
            lines.add(content.substring(start));
        }
        return lines;
    }

    private static String safePath(String path) {
        String value = path == null || path.isBlank() ? "file" : path;
        value = value.replace('\\', '/').replace('\r', ' ').replace('\n', ' ');
        while (value.startsWith("/")) value = value.substring(1);
        return value.isBlank() ? "file" : value;
    }
}
