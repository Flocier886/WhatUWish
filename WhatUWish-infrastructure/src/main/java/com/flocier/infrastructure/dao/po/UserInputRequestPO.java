package com.flocier.infrastructure.dao.po;

import lombok.Data;

import java.time.LocalDateTime;

/** 字段与 run_user_input_request 表一一对应。 */
@Data
public class UserInputRequestPO {
    private String requestId;
    private String runId;
    private String sessionId;
    private String userId;
    private String toolCallId;
    private String kind;
    private String question;
    private String optionsJson;
    private String questionsJson;
    private Boolean allowFreeText;
    private String status;
    private String answerOptionId;
    private String answerText;
    private String answersJson;
    private String resumeRequestId;
    private String resumeRunId;
    private LocalDateTime expiresAt;
    private LocalDateTime createdAt;
    private LocalDateTime answeredAt;
}
