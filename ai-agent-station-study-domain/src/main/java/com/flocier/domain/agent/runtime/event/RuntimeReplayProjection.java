package com.flocier.domain.agent.runtime.event;

import java.util.List;

/** 历史回放的受控展示投影，dataIncomplete 用于提示旧账本事实缺失。 */
public record RuntimeReplayProjection(List<RuntimeEvent> events, boolean dataIncomplete) {
}
