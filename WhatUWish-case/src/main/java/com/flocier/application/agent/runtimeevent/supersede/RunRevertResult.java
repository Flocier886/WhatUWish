package com.flocier.application.agent.runtimeevent.supersede;

import java.util.List;

/** REVERT 结果：本次新隐藏的 Run 标识与数量（不包含此前已隐藏的 Run）。 */
public record RunRevertResult(List<String> revertedRunIds, int count) {
}
