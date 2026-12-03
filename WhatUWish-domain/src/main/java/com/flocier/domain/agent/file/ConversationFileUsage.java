package com.flocier.domain.agent.file;

/** 文件配额已用量；与 conversation.files.* 上限同源展示。 */
public record ConversationFileUsage(long usedFiles, long usedBytes) {
}
