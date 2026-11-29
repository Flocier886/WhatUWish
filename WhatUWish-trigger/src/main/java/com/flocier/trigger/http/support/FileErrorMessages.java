package com.flocier.trigger.http.support;

import java.util.Map;

/** 文件访问业务码的可展示安全文案；业务码本身仍保留在响应顶层 code。 */
public final class FileErrorMessages {

    private static final Map<String, String> MESSAGES = Map.ofEntries(
            Map.entry("FILE_SESSION_FORBIDDEN", "文件会话不存在或已被删除"),
            Map.entry("FILE_NOT_FOUND", "文件不存在或已被删除"),
            Map.entry("FILE_TOO_LARGE", "文件超过大小限制"),
            Map.entry("FILE_UPLOAD_BUSY", "文件上传繁忙，请稍后重试"),
            Map.entry("FILE_EMPTY", "文件内容为空"),
            Map.entry("FILE_SELECTION_INVALID", "文件选择无效"),
            Map.entry("FILE_SIZE_MISMATCH", "文件大小与声明不一致"),
            Map.entry("FILE_COUNT_LIMIT", "文件数量超过限制"),
            Map.entry("FILE_STORAGE_MISMATCH", "文件存储状态不一致"),
            Map.entry("FILE_NOT_READY", "文件尚未就绪，请刷新后查看"),
            Map.entry("FILE_UNAVAILABLE", "文件暂时不可用，请刷新后查看"),
            Map.entry("FILE_PREVIEW_UNSUPPORTED", "该文件类型暂不支持预览")
    );

    private FileErrorMessages() {
    }

    public static String message(String code) {
        if (code == null) {
            return "文件操作失败，请刷新后查看";
        }
        return MESSAGES.getOrDefault(code, "文件操作失败，请刷新后查看");
    }
}
