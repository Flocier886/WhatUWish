package com.flocier.application.agent.userinput;

/** 回答结果；重复回答返回同一 resumeRequestId。 */
public record UserInputAnswerResultDTO(String requestId, String status, String resumeRequestId) {
}
