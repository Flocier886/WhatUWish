package com.flocier.domain.agent.runtime.event;

import com.flocier.domain.agent.runtime.userinput.UserInputOptions;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import lombok.Getter;

import java.util.List;
import java.util.Map;

/**
 * 等待用户输入事件的 payload。
 *
 * <p>新增字段全部可选：没有 {@code requestId} 的等待仍是桌面接管，旧 replay 反序列化不受影响。
 * HITL 提问只在 {@code requestId} 存在时才可回答。</p>
 */
@Getter
public final class RunWaitingUserInputPayload implements RuntimeEventPayload {
    private final String status = "WAITING_USER_INPUT";
    private final String message;
    private final String requestId;
    private final String kind;
    private final String question;
    private final List<Map<String, Object>> options;
    private final Boolean allowFreeText;
    private final String expiresAt;

    /** 桌面接管：保持旧 payload 语义。 */
    public RunWaitingUserInputPayload() {
        this.message = "等待用户完成桌面操作";
        this.requestId = null;
        this.kind = null;
        this.question = null;
        this.options = null;
        this.allowFreeText = null;
        this.expiresAt = null;
    }

    private RunWaitingUserInputPayload(UserInputRequestRecord record) {
        this.message = "等待用户回答";
        this.requestId = record.getRequestId();
        this.kind = record.getKind();
        this.question = record.getQuestion();
        this.options = UserInputOptions.parse(record.getOptionsJson());
        this.allowFreeText = record.getAllowFreeText();
        this.expiresAt = record.getExpiresAt() == null ? null : record.getExpiresAt().toString();
    }

    public static RunWaitingUserInputPayload from(UserInputRequestRecord record) {
        return record == null ? new RunWaitingUserInputPayload() : new RunWaitingUserInputPayload(record);
    }
}
