package com.flocier.application.agent.image.result;

import java.util.List;
import lombok.Builder;
import lombok.Value;

/** 工作台图片生成历史的稳定分页结果。 */
@Value
@Builder
public class ImageWorkbenchHistoryPageView {
    String sessionId;
    int pageNo;
    int pageSize;
    long total;
    boolean hasMore;
    List<ImageWorkbenchHistoryItemView> items;
}
