package com.flocier.domain.agent.runtime.artifact;

import com.flocier.domain.agent.runtime.agent.AgentContext;

/** 存储访问边界。实现只能消费已登记的稳定引用。 */
public interface ArtifactStorageGateway {
    ArtifactStorageReadResult read(ArtifactRuntimeReadReference reference, AgentContext context);
}
