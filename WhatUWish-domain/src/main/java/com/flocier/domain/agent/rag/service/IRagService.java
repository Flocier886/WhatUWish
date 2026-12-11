package com.flocier.domain.agent.rag.service;

import com.flocier.domain.agent.rag.model.RagDocumentSource;

import java.util.List;

public interface IRagService {
    void storeRagFile(String name, String tag, List<RagDocumentSource> files);
}
