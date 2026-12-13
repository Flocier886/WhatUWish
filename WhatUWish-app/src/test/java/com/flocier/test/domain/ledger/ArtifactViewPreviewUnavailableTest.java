package com.flocier.test.domain.ledger;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFileMapper;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewPolicy;
import com.flocier.domain.agent.artifact.view.ArtifactViewFactory;
import com.flocier.domain.agent.artifact.view.ArtifactViewV1;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.types.artifact.model.ArtifactAccessState;
import org.junit.Assert;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.junit.runners.Parameterized;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/**
 * T-20261213-165：可访问、格式已识别、preview 为 null 且超过该 kind 上限时，
 * 视图必须给出 PREVIEW_UNAVAILABLE/OVERSIZE，且 size/limit 与 ArtifactPreviewPolicy 常量一致。
 */
@RunWith(Parameterized.class)
public class ArtifactViewPreviewUnavailableTest {

    private final String label;
    private final String mimeType;
    private final String fileName;
    private final String declaredKind;
    private final long limit;

    public ArtifactViewPreviewUnavailableTest(String label, String mimeType, String fileName,
                                              String declaredKind, long limit) {
        this.label = label;
        this.mimeType = mimeType;
        this.fileName = fileName;
        this.declaredKind = declaredKind;
        this.limit = limit;
    }

    @Parameterized.Parameters(name = "{0}")
    public static Collection<Object[]> cases() {
        List<Object[]> cases = new ArrayList<>();
        cases.add(new Object[]{"markdown", "text/markdown", "big.md", null,
                ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"image", "image/png", "big.png", "image",
                ArtifactPreviewPolicy.IMAGE_PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"pdf", "application/pdf", "big.pdf", "pdf",
                ArtifactPreviewPolicy.PDF_PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "big.docx", "docx", ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"pptx", ArtifactPreviewPolicy.PPTX_MIME, "big.pptx", "pptx",
                ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"legacy-doc", "application/msword", "big.doc", "legacy-doc",
                ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                "big.xlsx", "spreadsheet", ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"csv", "text/csv", "big.csv", "spreadsheet",
                ArtifactPreviewPolicy.CSV_PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"text", "text/plain", "big.txt", "text",
                ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"html", "text/html", "big.html", "html",
                ArtifactPreviewPolicy.HTML_PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"svg", ArtifactPreviewPolicy.SVG_MIME, "big.svg", null,
                ArtifactPreviewPolicy.SVG_PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"video", ArtifactPreviewPolicy.MP4_MIME, "big.mp4", null,
                ArtifactPreviewPolicy.VIDEO_PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"audio", ArtifactPreviewPolicy.MP3_MIME, "oversize.mp3", null,
                ArtifactPreviewPolicy.AUDIO_PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"json", "application/json", "big.json", null,
                ArtifactPreviewPolicy.JSON_PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"code", "text/plain", "big.py", null,
                ArtifactPreviewPolicy.CODE_PREVIEW_LIMIT_BYTES});
        cases.add(new Object[]{"model3d", ArtifactPreviewPolicy.GLB_MIME, "big.glb", null,
                ArtifactPreviewPolicy.MODEL3D_PREVIEW_LIMIT_BYTES});
        return cases;
    }

    @Test
    public void shouldReportOversizeOnlyWhenRecognizedFormatExceedsPolicyLimit() {
        long size = limit + 1;
        ArtifactLedgerEntity ledger = ledger(fileName, mimeType, size, declaredKind);
        ArtifactDeliveryFile delivery = ArtifactDeliveryFileMapper.fromLedger(
                ledger, ArtifactAccessState.AVAILABLE, true);

        ArtifactViewV1 view = ArtifactViewFactory.fromLive(ledger, delivery, "ref");

        Assert.assertEquals(label, "AVAILABLE", view.getAccess().getState());
        Assert.assertNull(label + " 超限时 preview 应为 null", view.getPreview());
        Assert.assertFalse(view.getCapabilities().isPreview());
        ArtifactViewV1.PreviewUnavailable unavailable = view.getPreviewUnavailable();
        Assert.assertNotNull(label + " 格式已识别且超限时必须给出原因", unavailable);
        Assert.assertEquals("OVERSIZE", unavailable.getReason());
        Assert.assertEquals(Long.valueOf(size), unavailable.getSize());
        Assert.assertEquals(Long.valueOf(limit), unavailable.getLimit());

        String json = JSON.toJSONString(view);
        Assert.assertFalse(json.contains("storageKey"));
        Assert.assertFalse(json.contains("storageRef"));
        Assert.assertFalse(json.contains("private/artifacts"));
    }

    private ArtifactLedgerEntity ledger(String name, String mime, long size, String declaredKind) {
        String metadata = declaredKind == null ? null
                : "{\"preview\":{\"kind\":\"" + declaredKind + "\",\"schemaVersion\":\"v1\"}}";
        return ArtifactLedgerEntity.builder().artifactId("art_oversize").runId("run-1").sessionId("session-1")
                .requestId("request-1").toolInvocationId("tool-1").toolCallId("call-1")
                .artifactRole("output").visibility("visible").sourceType("file").sourceId("art_oversize")
                .sourceName("workspace_register").artifactType("file").artifactName(name).fileName(name)
                .storageType("file_ref").storageKey("private/artifacts/" + name)
                .storageRef("private/artifacts/" + name).contentSummary("safe summary")
                .mimeType(mime).fileSize(size).metadataJson(metadata).deleted(0).createdAt(Instant.EPOCH).build();
    }
}
