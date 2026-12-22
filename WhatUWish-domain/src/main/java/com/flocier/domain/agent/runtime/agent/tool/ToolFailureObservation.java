package com.flocier.domain.agent.runtime.agent.tool;

import org.apache.commons.lang3.StringUtils;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * T-10b：模型可见失败信封。
 *
 * <p>统一输出 {@code tool_ok=false}、人话原因与下一步；不把 URL、Java 类名/堆栈、
 * chunked 等传输细节塞进 observation。detail 只保留经过清洗的短说明。</p>
 */
public final class ToolFailureObservation {

    private static final int DETAIL_LIMIT = 240;
    private static final Pattern URL = Pattern.compile("(?i)https?://\\S+");
    private static final Pattern JAVA_SYMBOL = Pattern.compile("(?i)\\b(?:java|javax|jakarta|org\\.springframework|com\\.flocier)\\.[\\w.$]+");
    private static final Pattern STACK_FRAME = Pattern.compile("(?m)^\\s*at\\s+[\\w.$]+\\(.*\\)\\s*$");
    private static final Pattern CAUSED_BY = Pattern.compile("(?m)^\\s*Caused by:.*$");
    private static final Pattern WHITESPACE = Pattern.compile("[\\t\\r\\n]+");

    private ToolFailureObservation() {
    }

    public static boolean isEnvelope(String observation) {
        return observation != null && observation.stripLeading().startsWith("tool_ok=false");
    }

    public static String format(String errorCode, String errorMessage, String detail) {
        String category = category(errorCode, errorMessage);
        String human = defaultReason(category);
        String cleanMessage = sanitize(errorMessage);
        String reason = human;
        String messageDetail = null;
        if (cleanMessage != null && !cleanMessage.equals(human)) {
            if ("cancelled".equals(category)) {
                // D265：取消原因固定一句；调用方/用户消息放详情，避免“操作已取消，未完成。 用户已停止运行。”重复。
                messageDetail = cleanMessage;
            } else {
                reason = human + " " + cleanMessage;
            }
        }
        StringBuilder text = new StringBuilder("tool_ok=false\n")
                .append("原因：").append(reason);
        String next = nextStep(category);
        if (StringUtils.isNotBlank(next)) {
            text.append("\n下一步：").append(next);
        }
        String safeDetail = sanitize(detail);
        StringBuilder detailText = new StringBuilder();
        if (messageDetail != null) {
            detailText.append(messageDetail);
        }
        if (StringUtils.isNotBlank(safeDetail) && !safeDetail.equals(reason)
                && !safeDetail.equals(messageDetail)) {
            if (detailText.length() > 0) detailText.append(' ');
            detailText.append(safeDetail);
        }
        if (detailText.length() > 0) {
            text.append("\n详情：").append(StringUtils.abbreviate(detailText.toString(), DETAIL_LIMIT));
        }
        return text.toString();
    }

    /** 七类：not_found / invalid_argument / upstream / policy_blocked / cancelled / timeout / execution。 */
    public static String category(String errorCode, String message) {
        String code = StringUtils.defaultString(errorCode).toLowerCase(Locale.ROOT);
        String text = StringUtils.defaultString(message).toLowerCase(Locale.ROOT);
        if (code.contains("cancel") || code.contains("interrupt") || text.contains("取消") || text.contains("中断")) {
            return "cancelled";
        }
        if (code.contains("timeout") || code.contains("timed_out") || text.contains("超时")) {
            return "timeout";
        }
        if (code.contains("external_substitution_blocked")) {
            return "policy_blocked";
        }
        if (code.contains("browser_offline") || text.contains("浏览器未连接")) {
            return "browser_offline";
        }
        if (code.contains("not_found") || code.contains("missing") || code.contains("not_exist")
                || text.contains("未找到") || text.contains("不存在")) {
            return "not_found";
        }
        if (code.contains("invalid") || code.contains("argument") || code.contains("parameter")
                || code.contains("bad_request") || text.contains("参数") || text.contains("不能为空")
                || text.contains("无效") || text.contains("格式错误")) {
            return "invalid_argument";
        }
        if (code.contains("upstream") || code.contains("provider") || code.contains("denied")
                || code.contains("forbidden") || code.contains("unauthorized") || code.contains("config")
                || code.contains("unavailable") || code.contains("storage")
                || text.contains("上游") || text.contains("拒绝") || text.contains("不可用")
                || text.contains("未授权") || text.contains("权限")) {
            return "upstream";
        }
        return "execution";
    }

    public static String sanitize(String value) {
        if (StringUtils.isBlank(value)) {
            return null;
        }
        String clean = STACK_FRAME.matcher(value).replaceAll(" ");
        clean = CAUSED_BY.matcher(clean).replaceAll(" ");
        clean = URL.matcher(clean).replaceAll("[链接]");
        clean = JAVA_SYMBOL.matcher(clean).replaceAll("[内部标识]");
        clean = clean.replaceAll("(?i)chunked", " ");
        clean = WHITESPACE.matcher(clean).replaceAll(" ").strip();
        return StringUtils.isBlank(clean) ? null : clean;
    }

    private static String defaultReason(String category) {
        return switch (category) {
            case "not_found" -> "未找到所需资源。";
            case "invalid_argument" -> "调用参数不正确。";
            case "upstream" -> "上游服务拒绝或暂时不可用。";
            case "cancelled" -> "操作已取消，未完成。";
            case "timeout" -> "操作超时，未完成。";
            case "browser_offline" -> "浏览器未连接。";
            case "policy_blocked" -> "来源边界策略已阻止该工具调用。";
            default -> "工具执行时出现异常。";
        };
    }

    private static String nextStep(String category) {
        return switch (category) {
            case "not_found" -> "检查路径、ID 或查询条件后重试；不要重复相同请求。";
            case "invalid_argument" -> "按工具参数说明修正后重试。";
            case "upstream" -> "稍后重试、缩小请求范围或改用其他可用来源。";
            case "cancelled" -> "如需继续，请重新发起。";
            case "timeout" -> "缩小范围、减少数据量或稍后重试。";
            case "browser_offline" -> "连接浏览器扩展后重试；不要重复相同调用。";
            case "policy_blocked" -> "请基于工作区中的已上传文件继续；如文件缺失，请提示用户上传或粘贴。";
            default -> "检查输入和运行环境；相同失败不要反复重试。";
        };
    }

}
