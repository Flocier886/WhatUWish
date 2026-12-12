package com.flocier.infrastructure.artifact.port;

import com.flocier.domain.agent.artifact.content.ArtifactBoundedInputStream;
import com.flocier.domain.agent.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.artifact.content.ArtifactStoredContent;
import com.flocier.types.artifact.exception.ArtifactContentStoreException;

import java.io.IOException;
import java.io.InputStream;
import java.util.Set;

/** 具体物理存储的内部 SPI，不承担账本、授权或公开协议职责。 */
public interface ArtifactContentStoreBackend {
    Set<String> storageTypes();

    ArtifactStoredContent inspect(ArtifactContentLocator locator);

    InputStream openDownload(ArtifactContentLocator locator);

    byte[] readPreview(ArtifactContentLocator locator, int maxBytes);

    /** 默认按 offset skip 后限长；支持 Range 的 Backend 应覆盖为原生区间请求。 */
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
                // 原始失败优先。
            }
            throw new ArtifactContentStoreException("ARTIFACT_UNAVAILABLE", exception);
        }
    }
}
