package com.flocier.application.agent.artifact.library;

import java.util.List;

/**
 * 产物库批量删除结果：逐项返回稳定状态，非归属/不存在统一为 NOT_FOUND，不泄露存在性。
 */
public record ArtifactBatchDeleteResult(int requested, int deleted, int notFound, List<Item> items) {

    public static final String STATUS_DELETED = "DELETED";
    public static final String STATUS_NOT_FOUND = "NOT_FOUND";

    public record Item(String artifactId, String status) {
    }
}
