package com.flocier.application.agent.file;

/** 文件配额视图；上限与上传配置同源。 */
public record ConversationFileQuota(long usedBytes, long usedFiles, int maxFileBytes, int maxFilesPerSession) {
}
