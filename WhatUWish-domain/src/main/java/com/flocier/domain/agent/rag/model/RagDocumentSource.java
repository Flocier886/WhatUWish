package com.flocier.domain.agent.rag.model;

import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;

/**
 * domain 层 RAG 文档输入，不依赖 Web 上传类型。
 *
 * <p>{@code filename} 保持原始文件名，供 Tika metadata {@code source} 与 ES 同步事件
 * {@code sourceFile} 使用；{@code content} 为文件字节。</p>
 */
public record RagDocumentSource(String filename, byte[] content) {

    /** 构造 Tika 可读取的资源；保留原始文件名，避免 metadata source 变化。 */
    public Resource toResource() {
        return new ByteArrayResource(content) {
            @Override
            public String getFilename() {
                return filename;
            }
        };
    }
}
