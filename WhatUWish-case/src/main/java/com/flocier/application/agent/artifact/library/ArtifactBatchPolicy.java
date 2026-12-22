package com.flocier.application.agent.artifact.library;

import com.flocier.types.exception.BadRequestException;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 产物库批量操作请求约束：去重、保持请求顺序、拒绝空值与超限。
 *
 * <p>单次最多 50 个产物，与列表页大小上限一致，避免一次批量请求造成无界查询/打包。</p>
 */
public final class ArtifactBatchPolicy {

    public static final int MAX_BATCH_SIZE = 50;

    private ArtifactBatchPolicy() {
    }

    public static List<String> normalize(List<String> artifactIds) {
        if (artifactIds == null || artifactIds.isEmpty()) {
            throw new BadRequestException("INVALID_BATCH_ARTIFACTS", "请选择要操作的产物");
        }
        if (artifactIds.size() > MAX_BATCH_SIZE) {
            throw limitExceeded();
        }
        Set<String> unique = new LinkedHashSet<>();
        for (String raw : artifactIds) {
            if (raw == null || raw.isBlank()) {
                throw new BadRequestException("INVALID_BATCH_ARTIFACTS", "产物标识不能为空");
            }
            unique.add(raw.trim());
            if (unique.size() > MAX_BATCH_SIZE) {
                throw limitExceeded();
            }
        }
        return List.copyOf(new ArrayList<>(unique));
    }

    private static BadRequestException limitExceeded() {
        return new BadRequestException("BATCH_LIMIT_EXCEEDED",
                "单次最多操作 " + MAX_BATCH_SIZE + " 个产物");
    }
}
