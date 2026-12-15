package com.flocier.domain.agent.runtime.agent.react;

import java.util.List;
import java.util.regex.Pattern;

/**
 * 清洗模型误输出到终答/部分结果中的原始工具调用协议块（KI-AGENT-001）。
 *
 * <p>只识别明确的协议标记（DSML 标签块、tool_call 标签块、常见原始 tool-call 分隔 token），
 * 普通 HTML/XML 尖括号、Markdown 代码块与中文正文保持不变。清洗后没有可读正文时返回空串，
 * 由调用方回退到受控摘要，不伪造完成内容。</p>
 */
public final class RawToolCallMarkerSanitizer {

    private static final String DSML_OPEN = "<｜｜DSML｜｜";
    private static final String DSML_CLOSE = "</｜｜DSML｜｜";
    private static final Pattern DSML_STRAY_TAG = Pattern.compile("</?｜｜DSML｜｜[^>]*>");

    private static final String TOOL_CALL_XML_OPEN = "<tool_call>";
    private static final String TOOL_CALL_XML_CLOSE = "</tool_call>";
    private static final String TOOL_CALL_PIPE = "<|tool_call|>";
    private static final String TOOL_CALL_PIPE_CLOSE = "</|tool_call|>";
    private static final String TOOL_CALL_PIPE_CLOSE_ALT = "<|/tool_call|>";
    private static final String DEEPSEEK_CALLS_BEGIN = "<｜tool▁calls▁begin｜>";
    private static final String DEEPSEEK_CALLS_END = "<｜tool▁calls▁end｜>";
    private static final String DEEPSEEK_CALL_BEGIN = "<｜tool▁call▁begin｜>";
    private static final String DEEPSEEK_CALL_END = "<｜tool▁call▁end｜>";
    private static final String DEEPSEEK_SEP = "<｜tool▁sep｜>";
    private static final String SECTION_BEGIN = "<|tool_calls_section_begin|>";
    private static final String SECTION_END = "<|tool_calls_section_end|>";
    private static final String CALL_BEGIN = "<|tool_call_begin|>";
    private static final String CALL_END = "<|tool_call_end|>";

    /** 任一明确协议标记出现即可判定需要清洗；未出现时调用方必须拿到原文。 */
    private static final List<String> MARKERS = List.of(
            DSML_OPEN, DSML_CLOSE,
            TOOL_CALL_XML_OPEN, TOOL_CALL_XML_CLOSE,
            DEEPSEEK_CALLS_BEGIN, DEEPSEEK_CALLS_END,
            DEEPSEEK_CALL_BEGIN, DEEPSEEK_CALL_END,
            DEEPSEEK_SEP,
            SECTION_BEGIN, SECTION_END,
            CALL_BEGIN, CALL_END,
            TOOL_CALL_PIPE, TOOL_CALL_PIPE_CLOSE, TOOL_CALL_PIPE_CLOSE_ALT
    );

    /** 只应单独移除的协议 token（成对块已在前面整体移除）。 */
    private static final List<String> STANDALONE_TOKENS = List.of(
            TOOL_CALL_XML_OPEN, TOOL_CALL_XML_CLOSE,
            DEEPSEEK_CALLS_BEGIN, DEEPSEEK_CALLS_END,
            DEEPSEEK_CALL_BEGIN, DEEPSEEK_CALL_END,
            DEEPSEEK_SEP,
            SECTION_BEGIN, SECTION_END,
            CALL_BEGIN, CALL_END,
            TOOL_CALL_PIPE, TOOL_CALL_PIPE_CLOSE, TOOL_CALL_PIPE_CLOSE_ALT
    );

    private RawToolCallMarkerSanitizer() {
    }

    /** 是否包含已知原始工具调用协议标记。 */
    public static boolean containsMarker(String text) {
        if (text == null || text.isEmpty()) {
            return false;
        }
        for (String marker : MARKERS) {
            if (text.contains(marker)) {
                return true;
            }
        }
        return false;
    }

    /**
     * 移除已知原始工具调用协议块并返回可展示正文。
     *
     * <p>不含任何已知标记时原样返回（不改空白、不改 Markdown）；移除后去除首尾空白，
     * 若内容全部是协议标记则返回空串。</p>
     */
    public static String sanitize(String raw) {
        if (raw == null || raw.isEmpty() || !containsMarker(raw)) {
            return raw;
        }
        String text = stripDsmlBlocks(raw);
        text = DSML_STRAY_TAG.matcher(text).replaceAll("");
        text = stripPairedBlock(text, TOOL_CALL_XML_OPEN, TOOL_CALL_XML_CLOSE, true);
        text = stripPairedBlock(text, DEEPSEEK_CALLS_BEGIN, DEEPSEEK_CALLS_END, true);
        text = stripPairedBlock(text, DEEPSEEK_CALL_BEGIN, DEEPSEEK_CALL_END, true);
        text = stripPairedBlock(text, SECTION_BEGIN, SECTION_END, true);
        text = stripPairedBlock(text, CALL_BEGIN, CALL_END, true);
        // <|tool_call|> 可能是独立 token；只有存在闭合标记时才按块处理，避免误删后续正文。
        text = stripPairedBlock(text, TOOL_CALL_PIPE, TOOL_CALL_PIPE_CLOSE, false);
        text = stripPairedBlock(text, TOOL_CALL_PIPE, TOOL_CALL_PIPE_CLOSE_ALT, false);
        for (String token : STANDALONE_TOKENS) {
            text = text.replace(token, "");
        }
        return text.strip();
    }

    /**
     * DSML 允许嵌套（calls 内包含多个 invoke），按标签深度找到外层闭合标记后整体移除；
     * 未闭合时移除起始标记后的全部内容，避免协议参数继续泄漏给用户。
     */
    private static String stripDsmlBlocks(String text) {
        StringBuilder out = new StringBuilder();
        int cursor = 0;
        int length = text.length();
        while (cursor < length) {
            int open = text.indexOf(DSML_OPEN, cursor);
            if (open < 0) {
                out.append(text, cursor, length);
                break;
            }
            int openEnd = text.indexOf('>', open + DSML_OPEN.length());
            if (openEnd < 0) {
                out.append(text, cursor, open);
                break;
            }
            out.append(text, cursor, open);
            int depth = 1;
            int scan = openEnd + 1;
            boolean closed = false;
            int regionEnd = length;
            while (scan < length) {
                int nextOpen = text.indexOf(DSML_OPEN, scan);
                int nextClose = text.indexOf(DSML_CLOSE, scan);
                if (nextClose < 0 && nextOpen < 0) {
                    break;
                }
                if (nextClose >= 0 && (nextOpen < 0 || nextClose < nextOpen)) {
                    int closeEnd = text.indexOf('>', nextClose + DSML_CLOSE.length());
                    if (closeEnd < 0) {
                        break;
                    }
                    depth--;
                    scan = closeEnd + 1;
                    if (depth == 0) {
                        regionEnd = scan;
                        closed = true;
                        break;
                    }
                } else {
                    int tagEnd = text.indexOf('>', nextOpen + DSML_OPEN.length());
                    if (tagEnd < 0) {
                        break;
                    }
                    depth++;
                    scan = tagEnd + 1;
                }
            }
            cursor = closed ? regionEnd : length;
        }
        return out.toString();
    }

    private static String stripPairedBlock(String text, String open, String close, boolean removeToEndWhenUnclosed) {
        int from = 0;
        while (from <= text.length()) {
            int start = text.indexOf(open, from);
            if (start < 0) {
                return text;
            }
            int end = text.indexOf(close, start + open.length());
            if (end < 0) {
                return removeToEndWhenUnclosed ? text.substring(0, start) : text;
            }
            text = text.substring(0, start) + text.substring(end + close.length());
            from = start;
        }
        return text;
    }
}
