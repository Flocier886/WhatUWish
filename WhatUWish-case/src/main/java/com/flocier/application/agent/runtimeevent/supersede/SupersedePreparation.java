package com.flocier.application.agent.runtimeevent.supersede;

import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;

/**
 * 替代准备结果：事务内已创建新 Run 并标记旧 Run。
 *
 * <p>{@code eventDraft} 使用新 Run 的信封身份、payload.runId 指向旧 Run；
 * 只有派发成功后才由调用方发布，派发失败走补偿且不发事件。</p>
 */
public record SupersedePreparation(RunLedgerEntity supersededRun, RunLedgerEntity newRun,
                                   RuntimeEventDraft eventDraft) {
}
