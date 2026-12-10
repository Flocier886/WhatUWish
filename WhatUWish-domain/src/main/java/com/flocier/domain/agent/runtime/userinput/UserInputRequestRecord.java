package com.flocier.domain.agent.runtime.userinput;

import lombok.Data;

import java.time.Instant;

/**
 * 一次 Agent 向用户提问的附属状态。
 *
 * <p>Run 与工具事实仍以 Ledger 为准；本记录只承载“等什么、答了什么、是否续跑”，
 * 不复制任何 Artifact 正文或密钥内容。</p>
 */
@Data
public class UserInputRequestRecord {
    private String requestId;
    private String runId;
    private String sessionId;
    /** 所属用户；身份接入前的历史数据可能为空，按不可见处理。 */
    private String userId;
    private String toolCallId;
    private String kind;
    private String question;
    /** [{id,label,description}]；无选项为 null。 */
    private String optionsJson;
    /** 规范问题数组 [{id,header,question,options,multiSelect,allowOther}]；旧记录为空。 */
    private String questionsJson;
    private Boolean allowFreeText;
    private String status;
    private String answerOptionId;
    private String answerText;
    /** 多题回答 [{questionId,optionIds,text}]；旧单题回答为空。 */
    private String answersJson;
    private String resumeRequestId;
    private String resumeRunId;
    private Instant expiresAt;
    private Instant createdAt;
    private Instant answeredAt;
}
