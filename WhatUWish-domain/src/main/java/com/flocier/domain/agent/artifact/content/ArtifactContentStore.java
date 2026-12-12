package com.flocier.domain.agent.artifact.content;

import com.flocier.types.artifact.exception.ArtifactContentStoreException;

import java.io.IOException;
import java.io.InputStream;

/** Artifact 物理内容的存储 Port。 */
public interface ArtifactContentStore {
    ArtifactStoredContent inspect(ArtifactContentLocator locator);

    InputStream openDownload(ArtifactContentLocator locator);

    byte[] readPreview(ArtifactContentLocator locator, int maxBytes);

    /**
     * 区间读取：Backend 支持原生 Range 时应透传，否则至少 skip 到 offset 后只暴露 length 字节。
     * 默认实现用于只实现基本能力的历史 Adapter，不会为 Range 先整包读入。
     */
    default InputStream openRange(ArtifactContentLocator locator, long offset, long length) {
        if (offset < 0 || length <= 0) {
            throw new ArtifactContentStoreException("ARTIFACT_UNAVAILABLE");
        }
        InputStream input = openDownload(locator);
        try {
            input.skipNBytes(offset);
            return new ArtifactBoundedInputStream(input, length);
        } catch (IOException exception) {
            try {
                input.close();
            } catch (IOException ignored) {
                // 原始失败优先，关闭失败不覆盖。
            }
            throw new ArtifactContentStoreException("ARTIFACT_UNAVAILABLE", exception);
        }
    }
}
