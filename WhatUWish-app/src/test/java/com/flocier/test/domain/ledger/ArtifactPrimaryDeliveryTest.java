package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeBinding;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeDescriptor;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeSource;
import com.flocier.domain.agent.runtime.artifact.selection.ArtifactSelectionResult;
import com.flocier.domain.agent.runtime.event.RunCompletedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.List;

public class ArtifactPrimaryDeliveryTest {

    @Test
    public void shouldTakeFirstSelectedArtifactAsPrimary() {
        ArtifactSelectionResult selection = ArtifactSelectionResult.builder()
                .summaryText("done")
                .fileList(List.of(binding("art_01"), binding("art_02")))
                .explicitSelection(true)
                .build();

        Assert.assertEquals("art_01", selection.primaryArtifactId());
    }

    @Test
    public void shouldReturnNullPrimaryWhenNothingWasDelivered() {
        ArtifactSelectionResult selection = ArtifactSelectionResult.builder()
                .summaryText("done").fileList(List.of()).explicitSelection(false).build();

        Assert.assertNull(selection.primaryArtifactId());
        Assert.assertNull(ArtifactSelectionResult.builder().summaryText("done").build().primaryArtifactId());
    }

    @Test
    public void shouldPreferUserDeliverableOverResearchSourcePackage() {
        ArtifactSelectionResult selection = ArtifactSelectionResult.builder()
                .summaryText("done")
                .fileList(List.of(researchSource("source-1"), binding("report", "report", "report.md")))
                .explicitSelection(false)
                .build();
        Assert.assertEquals("report", selection.primaryArtifactId());

        ArtifactSelectionResult onlySource = ArtifactSelectionResult.builder()
                .summaryText("done")
                .fileList(List.of(researchSource("source-1")))
                .explicitSelection(false)
                .build();
        Assert.assertNull(onlySource.primaryArtifactId());

        ArtifactSelectionResult explicitSource = ArtifactSelectionResult.builder()
                .summaryText("done")
                .fileList(List.of(researchSource("source-1"), binding("report", "report", "report.md")))
                .explicitSelection(true)
                .build();
        Assert.assertEquals("source-1", explicitSource.primaryArtifactId());
    }

    @Test
    public void shouldNotLetReportNamedInputMaterialWinPrimary() {
        ArtifactSelectionResult selection = ArtifactSelectionResult.builder()
                .summaryText("done")
                .fileList(List.of(
                        artifactSaveInput("input-1", "alias-report-input.md"),
                        reportOutput("report-1", "alias-report.md")))
                .explicitSelection(false)
                .build();

        Assert.assertEquals("report-1", selection.primaryArtifactId());
    }

    @Test
    public void shouldChooseExplicitWorkspaceRegisterOutputAsPrimary() {
        ArtifactSelectionResult selection = ArtifactSelectionResult.builder()
                .summaryText("done")
                .fileList(List.of(ArtifactRuntimeBinding.builder()
                        .source(ArtifactRuntimeSource.builder().runId("run-1").sessionId("session-1")
                                .requestId("request-1").toolCallId("call-register")
                                .toolName("workspace_register").build())
                        .descriptor(ArtifactRuntimeDescriptor.builder().artifactId("text-1")
                                .name("notes.md").fileName("notes.md").artifactType("file")
                                .artifactRole("output").visibility("visible")
                                .sourceName("workspace_register").mimeType("text/markdown").build())
                        .build()))
                .explicitSelection(false)
                .build();

        Assert.assertEquals("text-1", selection.primaryArtifactId());
    }

    @Test
    public void shouldKeepReportImageAndTextScoresStableWithWorkspaceRegisterBinding() {
        ArtifactRuntimeBinding text = binding("text-1", "file", "notes.md");
        ArtifactSelectionResult withReport = ArtifactSelectionResult.builder()
                .summaryText("done").fileList(List.of(text, reportOutput("report-1", "report.md")))
                .explicitSelection(false).build();
        ArtifactSelectionResult withImage = ArtifactSelectionResult.builder()
                .summaryText("done").fileList(List.of(text, binding("image-1", "image", "chart.png")))
                .explicitSelection(false).build();
        ArtifactSelectionResult withSource = ArtifactSelectionResult.builder()
                .summaryText("done").fileList(List.of(researchSource("source-1"), text))
                .explicitSelection(false).build();

        Assert.assertEquals("report-1", withReport.primaryArtifactId());
        Assert.assertEquals("image-1", withImage.primaryArtifactId());
        Assert.assertEquals("text-1", withSource.primaryArtifactId());
    }

    @Test
    public void shouldPublishPrimaryArtifactIdOnCompletedRunAndKeepLegacyOverloadNull() {
        RunLedgerEntity run = RunLedgerEntity.builder().runId("run-1").sessionId("session-1")
                .requestId("request-1").agentId("agent-1").status("COMPLETED")
                .summary("done").startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).build();

        RunCompletedPayload withPrimary = (RunCompletedPayload) new RuntimeEventMapper()
                .runFinished(run, List.of("art_01"), "art_01").getPayload();
        RunCompletedPayload legacy = (RunCompletedPayload) new RuntimeEventMapper()
                .runFinished(run, List.of("art_01")).getPayload();

        Assert.assertEquals("art_01", withPrimary.getPrimaryArtifactId());
        Assert.assertNull(legacy.getPrimaryArtifactId());
    }

    @Test
    public void shouldNotAttachPrimaryToFailedOrWaitingRuns() {
        RunLedgerEntity failed = RunLedgerEntity.builder().runId("run-f").sessionId("session-1")
                .requestId("request-1").agentId("agent-1").status("FAILED")
                .errorMessage("boom").startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).build();

        Assert.assertFalse(new RuntimeEventMapper().runFinished(failed, List.of("art_01"), "art_01")
                .getPayload() instanceof RunCompletedPayload);
    }

    private ArtifactRuntimeBinding binding(String artifactId) {
        return binding(artifactId, "file", "file.md");
    }

    private ArtifactRuntimeBinding binding(String artifactId, String type, String fileName) {
        return ArtifactRuntimeBinding.builder()
                .source(ArtifactRuntimeSource.builder().runId("run-1").sessionId("session-1")
                        .requestId("request-1").toolCallId("call-1").toolName("tool").build())
                .descriptor(ArtifactRuntimeDescriptor.builder().artifactId(artifactId)
                        .name(fileName).fileName(fileName).artifactType(type)
                        .artifactRole("output").visibility("visible").build())
                .build();
    }

    private ArtifactRuntimeBinding artifactSaveInput(String artifactId, String fileName) {
        return ArtifactRuntimeBinding.builder()
                .source(ArtifactRuntimeSource.builder().runId("run-1").sessionId("session-1")
                        .requestId("request-1").toolCallId("call-save").toolName("workspace_register").build())
                .descriptor(ArtifactRuntimeDescriptor.builder().artifactId(artifactId)
                        .name(fileName).fileName(fileName).artifactType("markdown")
                        .sourceName("workspace_register")
                        .artifactRole("output").visibility("visible").build())
                .build();
    }

    private ArtifactRuntimeBinding reportOutput(String artifactId, String fileName) {
        return ArtifactRuntimeBinding.builder()
                .source(ArtifactRuntimeSource.builder().runId("run-1").sessionId("session-1")
                        .requestId("request-1").toolCallId("call-report").toolName("report_tool").build())
                .descriptor(ArtifactRuntimeDescriptor.builder().artifactId(artifactId)
                        .name(fileName).fileName(fileName).artifactType("report")
                        .sourceName("report_tool")
                        .artifactRole("output").visibility("visible").build())
                .build();
    }

    private ArtifactRuntimeBinding researchSource(String artifactId) {
        return ArtifactRuntimeBinding.builder()
                .source(ArtifactRuntimeSource.builder().runId("run-1").sessionId("session-1")
                        .requestId("request-1").toolCallId("call-1").toolName("deep_search_tool").build())
                .descriptor(ArtifactRuntimeDescriptor.builder().artifactId(artifactId)
                        .name("deepsearch-source-package").fileName("deepsearch-source-package.md")
                        .artifactType("research_source_package").sourceName("deep_search_tool")
                        .artifactRole("output").visibility("visible").build())
                .build();
    }
}
