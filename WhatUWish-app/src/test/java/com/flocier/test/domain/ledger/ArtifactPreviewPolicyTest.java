package com.flocier.test.domain.ledger;

import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewPolicy;
import org.junit.Assert;
import org.junit.Test;

public class ArtifactPreviewPolicyTest {

    @Test
    public void shouldDescribeOnlyAvailableMarkdownWithinBudget() {
        ArtifactPreviewDescriptor markdown = ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/markdown", "report.bin", 128L);
        ArtifactPreviewDescriptor extensionFallback = ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, null, "REPORT.MD", 128L);

        Assert.assertEquals(ArtifactPreviewDescriptor.markdownV1(), markdown);
        Assert.assertEquals(ArtifactPreviewDescriptor.markdownV1(), extensionFallback);
        // T-20261212-135：JSON 属于新增预览 kind，未声明历史产物也按 MIME + 扩展名 + 预算回退。
        Assert.assertEquals(ArtifactPreviewDescriptor.jsonV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/json", "data.json", 128L));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.NOT_FOUND, "text/markdown", "report.md", 128L));
    }

    @Test
    public void shouldFailClosedForMissingInvalidAndOversizedSizes() {
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/markdown", "report.md", null));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/markdown", "report.md", -1L));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/markdown", "report.md",
                ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES + 1));
        Assert.assertNotNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/markdown", "report.md",
                ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES));
    }

    @Test
    public void shouldRequireExplicitAndMatchingProfilesForHtmlAndSlides() {
        Assert.assertEquals(ArtifactPreviewDescriptor.htmlV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/html", "report.html", 128L,
                ArtifactPreviewDescriptor.htmlV1()));
        Assert.assertEquals(ArtifactPreviewDescriptor.htmlV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/html", "canvas.html",
                ArtifactPreviewPolicy.HTML_PREVIEW_LIMIT_BYTES, ArtifactPreviewDescriptor.htmlV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/html", "canvas.html",
                ArtifactPreviewPolicy.HTML_PREVIEW_LIMIT_BYTES + 1, ArtifactPreviewDescriptor.htmlV1()));
        Assert.assertEquals(ArtifactPreviewDescriptor.htmlSlidesV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/html+slides", "slides.html", 128L,
                ArtifactPreviewDescriptor.htmlSlidesV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/html", "report.html", 128L));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/html", "report.html", 128L,
                ArtifactPreviewDescriptor.htmlSlidesV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/html+slides", "slides.html", 128L,
                ArtifactPreviewDescriptor.htmlV1()));
    }

    @Test
    public void shouldDescribeOnlyExplicitAndBudgetedRasterImageProfile() {
        Assert.assertEquals(ArtifactPreviewDescriptor.imageV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "image/png", "generated.png", 128L,
                ArtifactPreviewDescriptor.imageV1()));
        Assert.assertEquals(ArtifactPreviewDescriptor.imageV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "image/jpeg; charset=binary", "generated.jpeg",
                ArtifactPreviewPolicy.IMAGE_PREVIEW_LIMIT_BYTES, ArtifactPreviewDescriptor.imageV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "image/png", "generated.png", 128L));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "image/svg+xml", "generated.svg", 128L,
                ArtifactPreviewDescriptor.imageV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "image/png", "generated.png",
                ArtifactPreviewPolicy.IMAGE_PREVIEW_LIMIT_BYTES + 1, ArtifactPreviewDescriptor.imageV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.UNAVAILABLE, "image/png", "generated.png", 128L,
                ArtifactPreviewDescriptor.imageV1()));
    }

    @Test
    public void shouldPreviewOnlyDeclaredValidPdfWithinBudget() {
        Assert.assertEquals(ArtifactPreviewDescriptor.pdfV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/pdf", "report.pdf", 1024L,
                ArtifactPreviewDescriptor.pdfV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/pdf", "report.pdf", 1024L));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/pdf", "report.txt", 1024L,
                ArtifactPreviewDescriptor.pdfV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/pdf", "report.pdf",
                ArtifactPreviewPolicy.PDF_PREVIEW_LIMIT_BYTES + 1, ArtifactPreviewDescriptor.pdfV1()));
        Assert.assertTrue(ArtifactPreviewPolicy.matchesPdfSignature("%PDF-1.7".getBytes()));
        Assert.assertFalse(ArtifactPreviewPolicy.matchesPdfSignature("not a pdf".getBytes()));
    }

    @Test
    public void textProfileRequiresSafeMimeAndBudget() {
        Assert.assertEquals(ArtifactPreviewDescriptor.textV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "notes.txt", 12L,
                ArtifactPreviewDescriptor.textV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/octet-stream", "notes.txt", 12L,
                ArtifactPreviewDescriptor.textV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "notes.txt",
                ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES + 1, ArtifactPreviewDescriptor.textV1()));
        Assert.assertFalse(ArtifactPreviewPolicy.isUtf8Text(new byte[]{(byte) 0xc3, (byte) 0x28}));
        Assert.assertFalse(ArtifactPreviewPolicy.matchesRasterSignature("image/png", new byte[]{1, 2, 3}));
    }

    @Test
    public void pptxAndLegacyDocProfilesRequireExactTypeNameAndOfficeBudget() {
        String pptxMime = ArtifactPreviewPolicy.PPTX_MIME;
        String docxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

        Assert.assertEquals(ArtifactPreviewDescriptor.pptxV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, pptxMime, "阶段五验收.pptx", 1024L,
                ArtifactPreviewDescriptor.pptxV1()));
        Assert.assertEquals(ArtifactPreviewDescriptor.pptxV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, pptxMime, "阶段五验收.PPTX", 1024L));
        Assert.assertEquals(ArtifactPreviewDescriptor.legacyDocV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/msword", "report.doc", 1024L,
                ArtifactPreviewDescriptor.legacyDocV1()));
        Assert.assertEquals(ArtifactPreviewDescriptor.legacyDocV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/msword; charset=binary", "REPORT.DOC", 1024L));

        // .docx 绝不能误判为 legacy-doc。
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, docxMime, "report.docx", 1024L,
                ArtifactPreviewDescriptor.legacyDocV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/msword", "report.docx", 1024L,
                ArtifactPreviewDescriptor.legacyDocV1()));

        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, pptxMime, "slides.ppt", 1024L,
                ArtifactPreviewDescriptor.pptxV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/octet-stream", "slides.pptx", 1024L,
                ArtifactPreviewDescriptor.pptxV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, pptxMime, "slides.pptx", null,
                ArtifactPreviewDescriptor.pptxV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, pptxMime, "slides.pptx",
                ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES + 1, ArtifactPreviewDescriptor.pptxV1()));
        Assert.assertEquals(ArtifactPreviewDescriptor.pptxV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, pptxMime, "slides.pptx",
                ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES, ArtifactPreviewDescriptor.pptxV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.UNAVAILABLE, pptxMime, "slides.pptx", 1024L,
                ArtifactPreviewDescriptor.pptxV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, pptxMime, "slides.pptx", 1024L,
                new ArtifactPreviewDescriptor("unknown-kind", ArtifactPreviewDescriptor.V1)));

        Assert.assertTrue(ArtifactPreviewPolicy.isBinaryPreview(ArtifactPreviewDescriptor.pptxV1()));
        Assert.assertTrue(ArtifactPreviewPolicy.isBinaryPreview(ArtifactPreviewDescriptor.legacyDocV1()));
        Assert.assertTrue(ArtifactPreviewPolicy.matchesLegacyDocSignature(
                new byte[]{(byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0, (byte) 0xA1, (byte) 0xB1, 0x1A, (byte) 0xE1}));
        Assert.assertFalse(ArtifactPreviewPolicy.matchesLegacyDocSignature(new byte[]{'P', 'K', 3, 4}));
    }

    @Test
    public void officeProfilesRequireExactTypeNameBudgetAndAvailableContent() {
        String word = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        String excel = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        Assert.assertEquals(ArtifactPreviewDescriptor.docxV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, word, "report.docx", 1024L, ArtifactPreviewDescriptor.docxV1()));
        Assert.assertEquals(ArtifactPreviewDescriptor.spreadsheetV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, excel, "sales.xlsx", 1024L, ArtifactPreviewDescriptor.spreadsheetV1()));
        Assert.assertEquals(ArtifactPreviewDescriptor.spreadsheetV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/csv; charset=UTF-8", "sales.csv", 1024L,
                ArtifactPreviewDescriptor.spreadsheetV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, word, "report.doc", 1024L, ArtifactPreviewDescriptor.docxV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, excel, "sales.csv", 1024L, ArtifactPreviewDescriptor.spreadsheetV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, word, "report.docx", 1024L));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.UNAVAILABLE, word, "report.docx", 1024L, ArtifactPreviewDescriptor.docxV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, word, "report.docx", null, ArtifactPreviewDescriptor.docxV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, word, "report.docx",
                ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES + 1, ArtifactPreviewDescriptor.docxV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/csv", "sales.csv",
                ArtifactPreviewPolicy.CSV_PREVIEW_LIMIT_BYTES + 1, ArtifactPreviewDescriptor.spreadsheetV1()));
        Assert.assertTrue(ArtifactPreviewPolicy.matchesOfficeSignature(new byte[]{'P', 'K', 3, 4, 0}));
        Assert.assertFalse(ArtifactPreviewPolicy.matchesOfficeSignature("not an office file".getBytes()));
    }

    @Test
    public void legacyDocUsesOfficeBudgetInsteadOfTextPreviewBudget() {
        String legacyDoc = "application/msword";

        Assert.assertEquals(ArtifactPreviewDescriptor.legacyDocV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, legacyDoc, "stage-five-acceptance-2p.doc", 1L));
        // 83,968 B 超过 64KiB 文本预算，但仍应命中 Office 预览。
        Assert.assertTrue(83_968L > ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES);
        Assert.assertEquals(ArtifactPreviewDescriptor.legacyDocV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, legacyDoc, "stage-five-acceptance-2p.doc", 83_968L));
        Assert.assertEquals(ArtifactPreviewDescriptor.legacyDocV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, legacyDoc, "stage-five-acceptance-2p.doc",
                ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, legacyDoc, "stage-five-acceptance-2p.doc",
                ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES + 1));

        // 访问状态与大小非法时仍 fail-closed。
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.UNAVAILABLE, legacyDoc, "stage-five-acceptance-2p.doc", 83_968L));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, legacyDoc, "stage-five-acceptance-2p.doc", null));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, legacyDoc, "stage-five-acceptance-2p.doc", -1L));
    }

    @Test
    public void pptxUsesOfficeBudgetInsteadOfTextPreviewBudget() {
        Assert.assertTrue(83_968L > ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES);
        Assert.assertEquals(ArtifactPreviewDescriptor.pptxV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, ArtifactPreviewPolicy.PPTX_MIME, "large.pptx", 83_968L));
        Assert.assertEquals(ArtifactPreviewDescriptor.pptxV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, ArtifactPreviewPolicy.PPTX_MIME, "large.pptx",
                ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, ArtifactPreviewPolicy.PPTX_MIME, "large.pptx",
                ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES + 1));

        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.UNAVAILABLE, ArtifactPreviewPolicy.PPTX_MIME, "large.pptx", 83_968L));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, ArtifactPreviewPolicy.PPTX_MIME, "large.pptx", null));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, ArtifactPreviewPolicy.PPTX_MIME, "large.pptx", -1L));
    }

    @Test
    public void pdfAndDocxKeepOwnBudgetsAtBoundary() {
        Assert.assertEquals(ArtifactPreviewDescriptor.pdfV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/pdf", "report.pdf",
                ArtifactPreviewPolicy.PDF_PREVIEW_LIMIT_BYTES, ArtifactPreviewDescriptor.pdfV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/pdf", "report.pdf",
                ArtifactPreviewPolicy.PDF_PREVIEW_LIMIT_BYTES + 1, ArtifactPreviewDescriptor.pdfV1()));

        String word = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        Assert.assertEquals(ArtifactPreviewDescriptor.docxV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, word, "report.docx",
                ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES, ArtifactPreviewDescriptor.docxV1()));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, word, "report.docx",
                ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES + 1, ArtifactPreviewDescriptor.docxV1()));
    }

    @Test
    public void previewLimitBytesIsTheSingleSourceForOversizeReason() {
        Assert.assertEquals(Long.valueOf(ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES),
                ArtifactPreviewPolicy.previewLimitBytes("text/markdown", "report.md"));
        Assert.assertEquals(Long.valueOf(ArtifactPreviewPolicy.AUDIO_PREVIEW_LIMIT_BYTES),
                ArtifactPreviewPolicy.previewLimitBytes("audio/mpeg", "oversize.mp3"));
        Assert.assertEquals(Long.valueOf(ArtifactPreviewPolicy.IMAGE_PREVIEW_LIMIT_BYTES),
                ArtifactPreviewPolicy.previewLimitBytes("image/png", "generated.png"));
        Assert.assertEquals(Long.valueOf(ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES),
                ArtifactPreviewPolicy.previewLimitBytes(ArtifactPreviewPolicy.PPTX_MIME, "slides.pptx"));
        Assert.assertEquals(Long.valueOf(ArtifactPreviewPolicy.CSV_PREVIEW_LIMIT_BYTES),
                ArtifactPreviewPolicy.previewLimitBytes("text/csv", "sales.csv"));
        Assert.assertNull("未知格式没有超限上限",
                ArtifactPreviewPolicy.previewLimitBytes("application/octet-stream", "archive.bin"));
        Assert.assertNull("HTML slides 由声明 profile 决定且无大小预算",
                ArtifactPreviewPolicy.previewLimitBytes("text/html+slides", "slides.html"));
    }

    @Test
    public void markdownStillUsesTextPreviewBudgetAtBoundary() {
        Assert.assertEquals(ArtifactPreviewDescriptor.markdownV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/markdown", "report.md",
                ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/markdown", "report.md",
                ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES + 1));
        Assert.assertNull(ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "notes.txt", 1L));
    }
}
