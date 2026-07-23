package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.runtime.artifact.ArtifactReplayResolver;
import com.flocier.domain.agent.runtime.artifact.ArtifactReplayResult;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeBinding;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeReadService;
import com.flocier.domain.agent.runtime.artifact.ArtifactStorageReadResult;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeDescriptor;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeFormatter;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeRegistry;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeSource;
import com.flocier.domain.agent.runtime.artifact.ArtifactSelectionParser;
import com.flocier.domain.agent.runtime.artifact.ArtifactSelectionResult;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.model.entity.AutoAgentExecuteResultEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import org.junit.Assert;
import org.junit.Test;

import java.util.List;

public class ArtifactRuntimeClosureTest {

    @Test
    public void shouldDeduplicateWithinSourceButKeepDifferentToolCalls() {
        ArtifactRuntimeRegistry registry = new ArtifactRuntimeRegistry();
        ArtifactRuntimeDescriptor descriptor = descriptor("artifact-1", "report.md", "visible", "output");
        ArtifactRuntimeSource first = source("call-1");
        ArtifactRuntimeSource second = source("call-2");

        registry.register(first, descriptor);
        registry.register(first, descriptor);
        registry.register(second, descriptor);

        Assert.assertEquals(2, registry.listBindings().size());
        Assert.assertEquals(1, registry.findByToolCallId("call-1").size());
        Assert.assertEquals(1, registry.findByToolCallId("call-2").size());
        Assert.assertEquals("call-1::artifact-1", registry.findByToolCallId("call-1").get(0).artifactKey());
    }

    @Test
    public void shouldOnlyExposeVisibleOutputAndParseKnownKeys() {
        ArtifactRuntimeRegistry registry = new ArtifactRuntimeRegistry();
        ArtifactRuntimeBinding visible = registry.register(source("call-visible"), descriptor("artifact-visible", "report.md", "visible", "output"));
        registry.register(source("call-internal"), descriptor("artifact-internal", "secret.txt", "internal", "output"));
        registry.register(source("call-preview"), descriptor("artifact-preview", "preview.txt", "visible", "intermediate"));

        ArtifactRuntimeFormatter formatter = new ArtifactRuntimeFormatter();
        String observation = formatter.appendToolArtifactSummary("tool completed", registry.findByToolCallId("call-visible"));
        Assert.assertTrue(observation.contains(visible.artifactKey()));
        Assert.assertFalse(observation.contains("secret.txt"));

        ArtifactSelectionResult selection = new ArtifactSelectionParser().parse(
                "done $$$ " + visible.artifactKey() + " unknown::key call-internal::artifact-internal", registry);
        Assert.assertTrue(selection.isExplicitSelection());
        Assert.assertEquals("done", selection.getSummaryText());
        Assert.assertEquals(List.of(visible.artifactKey()), selection.getArtifactRefs());
    }

    @Test
    public void shouldReplayOnlyRealVisibleOutputArtifacts() {
        ArtifactLedgerEntity output = ledger("artifact-output", "call-output", "visible", "output", 0, "file", "local_artifact_storage");
        ArtifactLedgerEntity internal = ledger("artifact-internal", "call-internal", "internal", "output", 0, "file", "local_artifact_storage");
        ArtifactLedgerEntity deleted = ledger("artifact-deleted", "call-deleted", "visible", "output", 1, "file", "local_artifact_storage");
        ArtifactLedgerEntity pseudo = ledger("artifact-pseudo", "call-pseudo", "visible", "output", 0, "tool_result", "inline_summary");
        ArtifactReplayResolver resolver = new ArtifactReplayResolver();

        ArtifactReplayResult explicit = resolver.resolve("summary $$$ call-output::artifact-output", List.of(output, internal, deleted, pseudo));
        Assert.assertTrue(explicit.isExplicitSelection());
        Assert.assertEquals("summary", explicit.getSummaryText());
        Assert.assertEquals(List.of("call-output::artifact-output"), explicit.getArtifactRefs());

        ArtifactReplayResult fallback = resolver.resolve("summary without selection", List.of(output, internal, deleted, pseudo));
        Assert.assertFalse(fallback.isExplicitSelection());
        Assert.assertEquals(List.of("call-output::artifact-output"), fallback.getArtifactRefs());
    }

    @Test
    public void shouldReturnSelectedArtifactsSeparatelyFromSummaryText() {
        ArtifactRuntimeRegistry registry = new ArtifactRuntimeRegistry();
        ArtifactRuntimeBinding binding = registry.register(source("call-result"),
                descriptor("artifact-result", "delivery.md", "visible", "output"));
        ArtifactSelectionResult selection = new ArtifactSelectionParser().parse(
                "delivery summary $$$ " + binding.artifactKey(), registry);

        AutoAgentExecuteResultEntity result = AutoAgentExecuteResultEntity.createSummaryResult(
                selection.getSummaryText(), "session-1", selection);

        Assert.assertEquals("delivery summary", result.getContent());
        Assert.assertEquals(List.of(binding.artifactKey()), result.getArtifactRefs());
        Assert.assertEquals(1, result.getFileList().size());
        Assert.assertEquals("delivery.md", result.getFileList().get(0).getFileName());
        Assert.assertEquals("session/run/artifact-result-delivery.md", result.getFileList().get(0).getStorageKey());
    }

    @Test
    public void shouldReadCurrentArtifactOnlyThroughRegisteredReference() {
        ArtifactRuntimeRegistry registry = new ArtifactRuntimeRegistry();
        ArtifactRuntimeBinding binding = registry.register(source("call-read"),
                descriptor("artifact-read", "readable.md", "visible", "output"));
        AgentContext context = AgentContext.builder().artifactRuntimeRegistry(registry).build();
        ArtifactRuntimeReadService readService = new ArtifactRuntimeReadService(null,
                (reference, ignored) -> ArtifactStorageReadResult.builder()
                        .success(true).reference(reference).preview("bounded preview").build());

        ArtifactStorageReadResult read = readService.readCurrent(context, binding.artifactKey());
        ArtifactStorageReadResult rejected = readService.readCurrent(context, "C:/unregistered/file.txt");

        Assert.assertTrue(read.isSuccess());
        Assert.assertEquals(binding.artifactKey(), read.getReference().getArtifactKey());
        Assert.assertFalse(rejected.isSuccess());
        Assert.assertEquals("artifact_not_found", rejected.getErrorCode());
    }

    private ArtifactRuntimeSource source(String toolCallId) {
        return ArtifactRuntimeSource.builder().runId("run-1").requestId("request-1").sessionId("session-1")
                .traceId("trace-1").step(1).toolCallId(toolCallId).toolName("file_write").build();
    }

    private ArtifactRuntimeDescriptor descriptor(String artifactId, String fileName, String visibility, String role) {
        return ArtifactRuntimeDescriptor.builder().artifactId(artifactId).name(fileName).fileName(fileName)
                .artifactType("file").artifactRole(role).visibility(visibility).sourceType("file_write")
                .sourceName("file_write").storageType("local_artifact_storage").storageKey("session/run/" + artifactId + "-" + fileName)
                .storageRef("session/run/" + artifactId + "-" + fileName).contentSummary("test artifact").fileSize(12L).build();
    }

    private ArtifactLedgerEntity ledger(String artifactId, String toolCallId, String visibility, String role,
                                        Integer deleted, String type, String storageType) {
        return ArtifactLedgerEntity.builder().artifactId(artifactId).toolCallId(toolCallId).visibility(visibility)
                .artifactRole(role).deleted(deleted).artifactType(type).storageType(storageType)
                .fileName(artifactId + ".txt").storageKey("session/run/" + artifactId).build();
    }
}
