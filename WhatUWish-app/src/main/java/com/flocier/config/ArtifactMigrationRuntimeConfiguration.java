package com.flocier.config;

import com.flocier.domain.agent.artifact.content.ArtifactContentStore;
import com.flocier.domain.agent.artifact.migration.ArtifactMigrationService;
import com.flocier.domain.agent.artifact.migration.ArtifactMigrationWriter;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
@ConditionalOnProperty(prefix = "artifact.content.s3", name = "enabled", havingValue = "true")
public class ArtifactMigrationRuntimeConfiguration {

    @Bean
    public ArtifactMigrationService artifactMigrationService(IArtifactLedgerRepository repository,
                                                             ArtifactContentStore contentStore,
                                                             ArtifactMigrationWriter writer) {
        return new ArtifactMigrationService(repository, contentStore, writer);
    }
}
