package com.flocier.application.agent.artifact.library;

import com.flocier.domain.agent.artifact.view.ArtifactViewV1;

import java.util.List;

/** 产物库一页；nextCursor 为 null 表示没有更多。 */
public record ArtifactLibraryPage(List<ArtifactViewV1> items, String nextCursor) {
}
