package com.flocier.application.agent.execute.inject;

import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * POST /runs/{runId}/inject 的 data。
 *
 * <p>accepted=true 只表示指导已进入本进程队列；accepted=false 时 mode 说明原因，
 * message 是可直接展示的中文安全文案。未受理时不含 message，保持字段可选。</p>
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record RunInjectResultDTO(boolean accepted, String mode, String runId, String message) {

    public static RunInjectResultDTO queued(String runId) {
        return new RunInjectResultDTO(true, RunInjectMode.QUEUED.wireName(), runId, null);
    }

    public static RunInjectResultDTO rejected(RunInjectMode mode, String runId, String message) {
        return new RunInjectResultDTO(false, mode.wireName(), runId, message);
    }
}
