package com.flocier.domain.agent.image.model;

import java.util.List;
import lombok.Builder;
import lombok.Value;

/** 工作台图片生成历史的分页结果。 */
@Value
@Builder
public class ImageWorkbenchHistoryPage {
    String sessionId;
    int pageNo;
    int pageSize;
    long total;
    boolean hasMore;
    List<ImageWorkbenchHistoryItem> items;
}
