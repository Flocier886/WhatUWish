package com.flocier.application.agent.runtimeevent.follow;

import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;

/**
 * 会话级跟随流解析出的目标 Run。
 *
 * <p>{@code live} 表示解析时该 Run 仍是本进程登记的活跃 Run，按实时 attach 处理；
 * 否则只回放已落账事件并在终态后关闭连接。最终是否继续挂接仍由 trigger 侧在打开
 * SSE 前重新确认，避免解析与建流之间 Run 刚好结束的竞态。</p>
 */
public record SessionFollowTarget(RuntimeRunReplayDTO run, boolean live) {
}
