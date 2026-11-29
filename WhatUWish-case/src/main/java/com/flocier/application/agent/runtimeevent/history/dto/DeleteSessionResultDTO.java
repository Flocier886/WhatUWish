package com.flocier.application.agent.runtimeevent.history.dto;

/** 软删除结果；重复删除返回 deleted=false，计数为 0。 */
public record DeleteSessionResultDTO(String sessionId, boolean deleted, int runCount, int fileCount,
                                     int artifactCount) {
}
