package com.flocier.application.agent.execute.cancel;

/**
 * 取消受理结果。
 *
 * <p>accepted=true 只表示停止信号已受理，终态事件随后到达；accepted=false 表示运行已经结束。</p>
 */
public record RunCancelResultDTO(String runId, String status, boolean accepted) {
}
