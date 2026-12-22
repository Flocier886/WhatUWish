package com.flocier.test.domain.ledger;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFileMapper;
import com.flocier.domain.agent.artifact.view.ArtifactViewFactory;
import com.flocier.domain.agent.artifact.view.ArtifactViewV1;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.ArtifactReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.ReplayEntryMetadata;
import com.flocier.types.artifact.model.ArtifactAccessState;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;

public class ArtifactViewContractTest {

    @Test
    public void shouldProjectAvailableMarkdownWithAccessPreviewCapabilitiesAndProvenance() {
        ArtifactLedgerEntity ledger = ledger("art_01", "市场分析报告.md", "report", "text/markdown");
        ledger.setMetadataJson("{\"relativePath\":\"outputs/report.md\",\"preview\":{\"kind\":\"markdown\",\"schemaVersion\":\"v1\"}}");
        ArtifactDeliveryFile delivery = ArtifactDeliveryFileMapper.fromLedger(
                ledger, ArtifactAccessState.AVAILABLE, true);

        ArtifactViewV1 view = ArtifactViewFactory.fromLive(ledger, delivery, "call_01::art_01");

        Assert.assertEquals("v1", view.getSchemaVersion());
        Assert.assertEquals("art_01", view.getArtifactId());
        Assert.assertEquals("call_01::art_01", view.getReference());
        Assert.assertEquals("市场分析报告.md", view.getName());
        Assert.assertEquals("report", view.getArtifactType());
        Assert.assertEquals("text/markdown", view.getMimeType());
        Assert.assertEquals(Long.valueOf(128L), view.getSize());
        Assert.assertEquals("safe summary", view.getSummary());
        Assert.assertEquals("VISIBLE", view.getVisibility());
        Assert.assertNull("实时阶段主交付未知", view.getPrimary());
        Assert.assertEquals("outputs/report.md", view.getRelativePath());
        Assert.assertEquals("AVAILABLE", view.getAccess().getState());
        Assert.assertNull(view.getAccess().getMissingReason());
        Assert.assertNull(view.getAccess().getMissingMessage());
        Assert.assertEquals("markdown", view.getPreview().getKind());
        Assert.assertEquals("v1", view.getPreview().getSchemaVersion());
        Assert.assertTrue(view.getPreview().getParams().isEmpty());
        Assert.assertTrue(view.getCapabilities().isPreview());
        Assert.assertTrue(view.getCapabilities().isDownload());
        Assert.assertEquals("report", view.getProvenance().getSourceType());
        Assert.assertEquals("deep_search_tool", view.getProvenance().getSourceName());
        Assert.assertEquals("tool-1", view.getProvenance().getToolInvocationId());
        Assert.assertEquals("call-1", view.getProvenance().getToolCallId());
        Assert.assertNull(view.getProvenance().getStepNo());
        Assert.assertEquals("deep_search_tool", view.getProvenance().getStage());

        String json = JSON.toJSONString(view);
        Assert.assertFalse(json.contains("storageKey"));
        Assert.assertFalse(json.contains("storageRef"));
        Assert.assertFalse(json.contains("downloadUrl"));
        Assert.assertFalse(json.contains("previewUrl"));
        Assert.assertFalse(json.contains("private/artifacts"));
    }

    @Test
    public void shouldProjectStepNoAndPrimaryOnlyFromProvidedLedgerFacts() {
        ArtifactLedgerEntity ledger = ledger("art_step", "step.md", "report", "text/markdown");
        ArtifactDeliveryFile delivery = ArtifactDeliveryFileMapper.fromLedger(
                ledger, ArtifactAccessState.AVAILABLE, true);

        ArtifactViewV1 withFacts = ArtifactViewFactory.fromLive(
                ledger, delivery, "art_step", "任务说明", 4, Boolean.TRUE);
        ArtifactViewV1 withoutFacts = ArtifactViewFactory.fromLive(
                ledger, delivery, "art_step", "任务说明");

        Assert.assertEquals(Integer.valueOf(4), withFacts.getProvenance().getStepNo());
        Assert.assertEquals(Boolean.TRUE, withFacts.getPrimary());
        Assert.assertNull(withoutFacts.getProvenance().getStepNo());
        Assert.assertNull(withoutFacts.getPrimary());

        ArtifactReplayEntry replay = new ArtifactReplayEntry(
                new ReplayEntryMetadata("artifact:art_step", 2, Instant.EPOCH, "run-1", false),
                "llm-1", "tool-1", "art_step", "step.md", "report", "text/markdown", 128L,
                "safe summary", "visible", "tool-1", "tool-1", "AVAILABLE", true, true, null,
                "report", "deep_search_tool", "call-1", null, "art_step", 6);
        ArtifactViewV1 replayView = ArtifactViewFactory.fromReplay(replay,
                ArtifactDeliveryFileMapper.fromReplay(replay), "art_step", "art_step");

        Assert.assertEquals(Integer.valueOf(6), replayView.getProvenance().getStepNo());
        Assert.assertEquals(Boolean.TRUE, replayView.getPrimary());
        Assert.assertEquals(Integer.valueOf(6), replay.getStepNo());
        String json = JSON.toJSONString(withFacts);
        Assert.assertTrue(json.contains("\"stepNo\":4"));
        Assert.assertTrue(json.contains("\"primary\":true"));
    }

    @Test
    public void shouldKeepDownloadAvailableWhenPreviewKindIsNotSupported() {
        ArtifactLedgerEntity ledger = ledger("art_svg", "diagram.svg", "file", "image/svg+xml");
        ledger.setMetadataJson("{\"preview\":{\"kind\":\"image\",\"schemaVersion\":\"v1\"}}");
        ArtifactDeliveryFile delivery = ArtifactDeliveryFileMapper.fromLedger(
                ledger, ArtifactAccessState.AVAILABLE, true);

        ArtifactViewV1 view = ArtifactViewFactory.fromLive(ledger, delivery, "art_svg");

        Assert.assertEquals("AVAILABLE", view.getAccess().getState());
        Assert.assertNull(view.getPreview());
        Assert.assertFalse(view.getCapabilities().isPreview());
        Assert.assertTrue(view.getCapabilities().isDownload());
        Assert.assertNull(view.getAccess().getMissingReason());
    }

    @Test
    public void shouldMapDeletedReplayToNotFoundDeletedWithDownloadDisabled() {
        ArtifactReplayEntry entry = replayEntry("art_deleted", "deleted.md", "report", "text/markdown",
                ArtifactAccessState.NOT_FOUND, false, null);
        ArtifactDeliveryFile delivery = ArtifactDeliveryFileMapper.fromReplay(entry);

        ArtifactViewV1 view = ArtifactViewFactory.fromReplay(entry, delivery, "art_deleted", null);

        Assert.assertEquals("NOT_FOUND", view.getAccess().getState());
        Assert.assertEquals("DELETED", view.getAccess().getMissingReason());
        Assert.assertEquals("产物已被删除", view.getAccess().getMissingMessage());
        Assert.assertNull(view.getPreview());
        Assert.assertFalse(view.getCapabilities().isPreview());
        Assert.assertFalse(view.getCapabilities().isDownload());
    }

    @Test
    public void shouldMapStorageMissingReplayToUnavailableWithoutPretendingPermissionDenied() {
        ArtifactReplayEntry entry = replayEntry("art_missing", "gone.pdf", "file", "application/pdf",
                ArtifactAccessState.UNAVAILABLE, false, null);
        ArtifactDeliveryFile delivery = ArtifactDeliveryFileMapper.fromReplay(entry);

        ArtifactViewV1 view = ArtifactViewFactory.fromReplay(entry, delivery, "art_missing", null);

        Assert.assertEquals("UNAVAILABLE", view.getAccess().getState());
        Assert.assertEquals("STORAGE_UNAVAILABLE", view.getAccess().getMissingReason());
        Assert.assertEquals("产物暂时无法读取，请稍后重试", view.getAccess().getMissingMessage());
    }

    @Test
    public void shouldResolveReplayPrimaryOnlyAgainstAuthoritativeId() {
        ArtifactReplayEntry first = replayEntry("art_01", "report.md", "report", "text/markdown",
                ArtifactAccessState.AVAILABLE, true, null);
        ArtifactReplayEntry second = replayEntry("art_02", "chart.png", "image", "image/png",
                ArtifactAccessState.AVAILABLE, true, null);

        ArtifactViewV1 primary = ArtifactViewFactory.fromReplay(first,
                ArtifactDeliveryFileMapper.fromReplay(first), "art_01", "art_01");
        ArtifactViewV1 other = ArtifactViewFactory.fromReplay(second,
                ArtifactDeliveryFileMapper.fromReplay(second), "art_02", "art_01");
        ArtifactViewV1 unknown = ArtifactViewFactory.fromReplay(first,
                ArtifactDeliveryFileMapper.fromReplay(first), "art_01", null);

        Assert.assertEquals(Boolean.TRUE, primary.getPrimary());
        Assert.assertEquals(Boolean.FALSE, other.getPrimary());
        Assert.assertNull(unknown.getPrimary());
    }

    @Test
    public void shouldAcceptPptxAndLegacyDocDeclaredPreviewsAndRejectUnknownKind() {
        ArtifactLedgerEntity pptx = ledger("art_pptx", "阶段五验收.pptx", "file",
                "application/vnd.openxmlformats-officedocument.presentationml.presentation");
        pptx.setMetadataJson("{\"preview\":{\"kind\":\"pptx\",\"schemaVersion\":\"v1\"}}");
        ArtifactViewV1 pptxView = ArtifactViewFactory.fromLive(pptx,
                ArtifactDeliveryFileMapper.fromLedger(pptx, ArtifactAccessState.AVAILABLE, true), "art_pptx");

        ArtifactLedgerEntity doc = ledger("art_doc", "旧版说明.doc", "file", "application/msword");
        doc.setMetadataJson("{\"preview\":{\"kind\":\"legacy-doc\",\"schemaVersion\":\"v1\"}}");
        ArtifactViewV1 docView = ArtifactViewFactory.fromLive(doc,
                ArtifactDeliveryFileMapper.fromLedger(doc, ArtifactAccessState.AVAILABLE, true), "art_doc");

        Assert.assertEquals("pptx", pptxView.getPreview().getKind());
        Assert.assertEquals("v1", pptxView.getPreview().getSchemaVersion());
        Assert.assertTrue(pptxView.getCapabilities().isPreview());
        Assert.assertEquals("legacy-doc", docView.getPreview().getKind());
        Assert.assertEquals("v1", docView.getPreview().getSchemaVersion());
        Assert.assertTrue(docView.getCapabilities().isPreview());

        ArtifactLedgerEntity unknown = ledger("art_unknown", "slides.pptx", "file",
                "application/vnd.openxmlformats-officedocument.presentationml.presentation");
        unknown.setMetadataJson("{\"preview\":{\"kind\":\"unknown-kind\",\"schemaVersion\":\"v1\"}}");
        ArtifactViewV1 unknownView = ArtifactViewFactory.fromLive(unknown,
                ArtifactDeliveryFileMapper.fromLedger(unknown, ArtifactAccessState.AVAILABLE, true), "art_unknown");
        Assert.assertNull(unknownView.getPreview());
        Assert.assertFalse(unknownView.getCapabilities().isPreview());
        Assert.assertTrue(unknownView.getCapabilities().isDownload());

        ArtifactLedgerEntity docx = ledger("art_docx", "report.docx", "file",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        docx.setMetadataJson("{\"preview\":{\"kind\":\"legacy-doc\",\"schemaVersion\":\"v1\"}}");
        ArtifactViewV1 docxView = ArtifactViewFactory.fromLive(docx,
                ArtifactDeliveryFileMapper.fromLedger(docx, ArtifactAccessState.AVAILABLE, true), "art_docx");
        Assert.assertNull(".docx 不能接受 legacy-doc", docxView.getPreview());
    }

    @Test
    public void shouldPreserveDeclaredPreviewParamsAndIgnoreInvalidShapes() {
        ArtifactLedgerEntity ledger = ledger("art_xlsx", "sales.xlsx", "file",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        ledger.setMetadataJson("{\"preview\":{\"kind\":\"spreadsheet\",\"schemaVersion\":\"v1\","
                + "\"params\":{\"sheetCount\":3,\"truncated\":true,\"unknownKey\":\"kept\"}}}");
        ArtifactViewV1 view = ArtifactViewFactory.fromLive(ledger,
                ArtifactDeliveryFileMapper.fromLedger(ledger, ArtifactAccessState.AVAILABLE, true), "art_xlsx");

        Assert.assertEquals("spreadsheet", view.getPreview().getKind());
        Assert.assertEquals(3, view.getPreview().getParams().get("sheetCount"));
        Assert.assertEquals(Boolean.TRUE, view.getPreview().getParams().get("truncated"));
        Assert.assertEquals("kept", view.getPreview().getParams().get("unknownKey"));

        ledger.setMetadataJson("{\"preview\":{\"kind\":\"spreadsheet\",\"schemaVersion\":\"v1\","
                + "\"params\":[1,2,3]}}");
        ArtifactViewV1 invalid = ArtifactViewFactory.fromLive(ledger,
                ArtifactDeliveryFileMapper.fromLedger(ledger, ArtifactAccessState.AVAILABLE, true), "art_xlsx");
        Assert.assertTrue("非对象 params 被忽略", invalid.getPreview().getParams().isEmpty());

        ledger.setMetadataJson("not-json");
        ArtifactViewV1 malformed = ArtifactViewFactory.fromLive(ledger,
                ArtifactDeliveryFileMapper.fromLedger(ledger, ArtifactAccessState.AVAILABLE, true), "art_xlsx");
        Assert.assertNull("malformed metadata 不应导致事件失败", malformed.getPreview());
    }

    @Test
    public void shouldRejectHostPathsSchemesAndTraversalInRelativePath() {
        Assert.assertEquals("outputs/report.md", ArtifactViewFactory.sanitizeRelativePath("outputs/report.md"));
        Assert.assertEquals("a/b_c-1.md", ArtifactViewFactory.sanitizeRelativePath("a/b_c-1.md"));
        Assert.assertNull(ArtifactViewFactory.sanitizeRelativePath("../etc/passwd"));
        Assert.assertNull(ArtifactViewFactory.sanitizeRelativePath("outputs/../../secret"));
        Assert.assertNull(ArtifactViewFactory.sanitizeRelativePath("C:\\temp\\report.md"));
        Assert.assertNull(ArtifactViewFactory.sanitizeRelativePath("outputs\\report.md"));
        Assert.assertNull(ArtifactViewFactory.sanitizeRelativePath("https://example.test/report.md"));
        Assert.assertNull(ArtifactViewFactory.sanitizeRelativePath("/tmp/report.md"));
        Assert.assertNull(ArtifactViewFactory.sanitizeRelativePath("outputs/re port.md"));
        Assert.assertNull(ArtifactViewFactory.sanitizeRelativePath(" outputs/report.md"));
        Assert.assertNull(ArtifactViewFactory.sanitizeRelativePath("outputs/report.md "));
        Assert.assertNull(ArtifactViewFactory.sanitizeRelativePath("a/./b"));
        Assert.assertNull(ArtifactViewFactory.sanitizeRelativePath(repeat("a", 256)));
    }

    @Test
    public void shouldRejectMaliciousRelativePathWhenProjectingReplay() {
        ArtifactReplayEntry entry = replayEntry("art_path", "chart.png", "image", "image/png",
                ArtifactAccessState.AVAILABLE, true, "../../etc/passwd");
        ArtifactViewV1 view = ArtifactViewFactory.fromReplay(entry,
                ArtifactDeliveryFileMapper.fromReplay(entry), "art_path", null);

        Assert.assertNull(view.getRelativePath());
    }

    @Test
    public void shouldReportOversizeAudioForLiveViewWithW5SizeAndLimit() {
        ArtifactLedgerEntity ledger = ledger("art_audio", "oversize.mp3", "file", "audio/mpeg", 34_603_018L);
        ArtifactViewV1 view = ArtifactViewFactory.fromLive(ledger,
                ArtifactDeliveryFileMapper.fromLedger(ledger, ArtifactAccessState.AVAILABLE, true), "art_audio");

        Assert.assertEquals("AVAILABLE", view.getAccess().getState());
        Assert.assertNull(view.getPreview());
        Assert.assertNotNull(view.getPreviewUnavailable());
        Assert.assertEquals("OVERSIZE", view.getPreviewUnavailable().getReason());
        Assert.assertEquals(Long.valueOf(34_603_018L), view.getPreviewUnavailable().getSize());
        Assert.assertEquals(Long.valueOf(com.flocier.domain.agent.artifact.content.ArtifactPreviewPolicy
                .AUDIO_PREVIEW_LIMIT_BYTES), view.getPreviewUnavailable().getLimit());
    }

    @Test
    public void shouldReportOversizeAudioForReplayView() {
        ArtifactReplayEntry entry = replayEntry("art_audio", "oversize.mp3", "file", "audio/mpeg",
                ArtifactAccessState.AVAILABLE, true, null, 34_603_018L, null);

        ArtifactViewV1 view = ArtifactViewFactory.fromReplay(entry,
                ArtifactDeliveryFileMapper.fromReplay(entry), "art_audio", null);

        Assert.assertNull(view.getPreview());
        Assert.assertNotNull(view.getPreviewUnavailable());
        Assert.assertEquals("OVERSIZE", view.getPreviewUnavailable().getReason());
        Assert.assertEquals(Long.valueOf(34_603_018L), view.getPreviewUnavailable().getSize());
    }

    @Test
    public void shouldNotReportOversizeForUnknownFormat() {
        ArtifactLedgerEntity ledger = ledger("art_bin", "archive.bin", "file",
                "application/octet-stream", 100_000_000L);
        ArtifactViewV1 view = ArtifactViewFactory.fromLive(ledger,
                ArtifactDeliveryFileMapper.fromLedger(ledger, ArtifactAccessState.AVAILABLE, true), "art_bin");

        Assert.assertNull(view.getPreview());
        Assert.assertNull("未知格式不得伪造超限原因", view.getPreviewUnavailable());
    }

    @Test
    public void shouldNotReportOversizeWhenSizeIsUnknown() {
        ArtifactLedgerEntity ledger = ledger("art_audio", "oversize.mp3", "file", "audio/mpeg", null);
        ArtifactViewV1 view = ArtifactViewFactory.fromLive(ledger,
                ArtifactDeliveryFileMapper.fromLedger(ledger, ArtifactAccessState.AVAILABLE, true), "art_audio");

        Assert.assertNull(view.getPreview());
        Assert.assertNull("大小未知时无法判断超限", view.getPreviewUnavailable());
    }

    @Test
    public void shouldNotReportOversizeWhenAccessIsNotAvailable() {
        ArtifactLedgerEntity ledger = ledger("art_audio", "oversize.mp3", "file", "audio/mpeg", 34_603_018L);
        ArtifactViewV1 view = ArtifactViewFactory.fromLive(ledger,
                ArtifactDeliveryFileMapper.fromLedger(ledger, ArtifactAccessState.NOT_FOUND, true), "art_audio");

        Assert.assertEquals("NOT_FOUND", view.getAccess().getState());
        Assert.assertNull(view.getPreview());
        Assert.assertNull("不可访问时只表达访问原因，不叠加超限", view.getPreviewUnavailable());
    }

    @Test
    public void shouldSerializePreviewUnavailableWithOnlyReasonSizeAndLimit() {
        ArtifactLedgerEntity ledger = ledger("art_audio", "oversize.mp3", "file", "audio/mpeg", 34_603_018L);
        ArtifactViewV1 view = ArtifactViewFactory.fromLive(ledger,
                ArtifactDeliveryFileMapper.fromLedger(ledger, ArtifactAccessState.AVAILABLE, true), "art_audio");

        String json = JSON.toJSONString(view);
        Assert.assertFalse(json.contains("storageKey"));
        Assert.assertFalse(json.contains("storageRef"));
        Assert.assertFalse(json.contains("private/artifacts"));
        com.alibaba.fastjson.JSONObject unavailable = JSON.parseObject(json).getJSONObject("previewUnavailable");
        Assert.assertNotNull(unavailable);
        Assert.assertEquals("OVERSIZE", unavailable.getString("reason"));
        Assert.assertEquals(34_603_018L, unavailable.getLongValue("size"));
        Assert.assertEquals(com.flocier.domain.agent.artifact.content.ArtifactPreviewPolicy
                .AUDIO_PREVIEW_LIMIT_BYTES, unavailable.getLongValue("limit"));
        Assert.assertEquals(java.util.Set.of("reason", "size", "limit"), unavailable.keySet());
    }

    private ArtifactLedgerEntity ledger(String id, String name, String type, String mime) {
        return ledger(id, name, type, mime, 128L);
    }

    private ArtifactLedgerEntity ledger(String id, String name, String type, String mime, Long size) {
        return ArtifactLedgerEntity.builder().artifactId(id).runId("run-1").sessionId("session-1")
                .requestId("request-1").toolInvocationId("tool-1").toolCallId("call-1")
                .artifactRole("output").visibility("visible").sourceType("report").sourceId(id)
                .sourceName("deep_search_tool").artifactType(type).artifactName(name).fileName(name)
                .storageType("file_ref").storageKey("private/artifacts/" + name)
                .storageRef("private/artifacts/" + name).contentSummary("safe summary")
                .mimeType(mime).fileSize(size).deleted(0).createdAt(Instant.EPOCH).build();
    }

    private ArtifactReplayEntry replayEntry(String id, String name, String type, String mime,
                                            ArtifactAccessState accessState, boolean downloadSupported,
                                            String relativePath) {
        com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor declared = switch (mime) {
            case "text/markdown" -> com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor.markdownV1();
            case "image/png" -> com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor.imageV1();
            default -> null;
        };
        return replayEntry(id, name, type, mime, accessState, downloadSupported, relativePath, 128L, declared);
    }

    private ArtifactReplayEntry replayEntry(String id, String name, String type, String mime,
                                            ArtifactAccessState accessState, boolean downloadSupported,
                                            String relativePath, Long size,
                                            com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor declared) {
        return new ArtifactReplayEntry(new ReplayEntryMetadata("artifact:" + id, 1, Instant.EPOCH, "run-1", false),
                "llm-1", "tool-1", id, name, type, mime, size, "safe summary", "visible", "tool-1",
                "deep_search_tool", accessState.name(), declared != null, downloadSupported, declared,
                "report", "deep_search_tool", "call-1", relativePath);
    }

    private String repeat(String value, int count) {
        return value.repeat(count);
    }
}
