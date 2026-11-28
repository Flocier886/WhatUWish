package com.flocier.domain.agent.ledger.service.rich;

import com.flocier.domain.agent.ledger.model.entity.RuntimeEventLedgerEntity;
import lombok.Value;

/** 公共 Rich 过程事实记录结果。 */
@Value
public class RichRuntimeProgressResult {
    RuntimeEventLedgerEntity fact;
    boolean duplicate;

    public static RichRuntimeProgressResult duplicateResult() {
        return new RichRuntimeProgressResult(null, true);
    }
}
