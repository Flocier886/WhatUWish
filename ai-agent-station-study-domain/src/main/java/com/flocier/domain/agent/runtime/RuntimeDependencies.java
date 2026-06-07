package com.flocier.domain.agent.runtime;

import com.flocier.domain.agent.adapter.repository.IAgentRepository;
import com.flocier.domain.agent.runtime.client.AiClientRuntimeRegistry;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.memory.MemoryFacade;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class RuntimeDependencies {
    private IAgentRepository repository;
    private AiClientRuntimeRegistry aiClientRuntimeRegistry;
    private LLM llm;
    private MemoryFacade memoryFacade;
}
