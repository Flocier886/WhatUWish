package com.flocier.application.agent.runtimeevent.live;

import com.flocier.domain.agent.runtime.event.RuntimeEvent;

import java.util.List;

/**
 * T-20261206-14：一次实时会话挂接的结果。
 *
 * <p>订阅与缓冲快照在同一把会话锁内完成，保证「快照之前的事件都在 backlog，
 * 快照之后的事件都会推给 subscriber」；调用方对两段按 eventId/factKey 去重即可。</p>
 *
 * @param subscription      挂接后的订阅句柄
 * @param backlog           挂接前已发布的实时事件快照（按发布顺序，可能已被有界淘汰）
 * @param backlogSessionSeq 与 backlog 同序的会话 seq；不进入事件信封，仅供 SSE id/游标使用
 */
public record RuntimeEventLiveAttachment(RuntimeEventSubscription subscription, List<RuntimeEvent> backlog,
                                         List<Long> backlogSessionSeq) {
}
