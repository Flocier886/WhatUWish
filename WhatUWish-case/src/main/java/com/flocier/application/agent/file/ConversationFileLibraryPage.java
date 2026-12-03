package com.flocier.application.agent.file;

import java.util.List;

/** 跨会话文件库一页；nextCursor 为 null 表示没有更多。 */
public record ConversationFileLibraryPage(List<ConversationFileView> items, String nextCursor) {
}
