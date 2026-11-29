package com.flocier.application.agent.runtimeevent.history.dto;

/** PATCH 会话请求；三个字段均可选，至少提供一个。 */
public record SessionUpdateCommand(String title, Boolean pinned, Boolean archived) {

    public boolean isEmpty() {
        return title == null && pinned == null && archived == null;
    }
}
