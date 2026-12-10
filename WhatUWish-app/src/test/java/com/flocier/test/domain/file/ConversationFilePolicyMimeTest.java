package com.flocier.test.domain.file;

import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewPolicy;
import com.flocier.domain.agent.file.ConversationFilePolicy;
import com.flocier.domain.agent.file.ConversationFileRecord;
import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

/** V-04：浏览器 octet-stream/空 MIME 按安全文本扩展名归一化，具体 MIME 不覆盖。 */
public class ConversationFilePolicyMimeTest {

    private static final byte[] TEXT = "hello".getBytes(StandardCharsets.UTF_8);
    private static final byte[] ZIP = {'P', 'K', 3, 4, 20, 0, 0, 0};
    private static final byte[] OLE2 = {(byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0,
            (byte) 0xA1, (byte) 0xB1, 0x1A, (byte) 0xE1};
    private static final byte[] PDF = "%PDF-1.7\n".getBytes(StandardCharsets.US_ASCII);
    private static final byte[] PNG = {(byte) 137, 80, 78, 71, 13, 10, 26, 10};
    private static final String OCTET = "application/octet-stream";
    private static final String PPTX_MIME = ArtifactPreviewPolicy.PPTX_MIME;
    private static final String DOCX_MIME =
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    private static final String DOC_MIME = ArtifactPreviewPolicy.LEGACY_DOC_MIME;
    private static final String XLSX_MIME =
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private static final String PDF_MIME = "application/pdf";

    @Test
    public void octetStreamIsNormalizedByKnownExtension() {
        Map<String, String> expected = new LinkedHashMap<>();
        expected.put("note.txt", "text/plain");
        expected.put("run.log", "text/plain");
        expected.put("readme.md", "text/markdown");
        expected.put("guide.markdown", "text/markdown");
        expected.put("table.csv", "text/csv");
        expected.put("data.tsv", "text/tab-separated-values");
        expected.put("payload.json", "application/json");
        expected.put("page.html", "text/html");
        expected.put("page.htm", "text/html");
        expected.put("feed.xml", "application/xml");
        expected.put("config.yaml", "application/yaml");
        expected.put("config.yml", "application/yaml");

        expected.forEach((name, mime) ->
                assertEquals(name, mime, ConversationFilePolicy.effectiveMime(OCTET, name, TEXT)));
    }

    @Test
    public void emptyOrBlankMimeIsTreatedAsGeneric() {
        assertEquals("text/plain", ConversationFilePolicy.effectiveMime(null, "drag-a.txt", TEXT));
        assertEquals("text/plain", ConversationFilePolicy.effectiveMime("", "drag-a.txt", TEXT));
        assertEquals("text/plain", ConversationFilePolicy.effectiveMime("   ", "drag-a.txt", TEXT));
        assertEquals("text/plain",
                ConversationFilePolicy.effectiveMime("application/octet-stream; charset=binary", "drag-a.txt", TEXT));
    }

    @Test
    public void declaredTextualSpecificMimeIsNeverOverridden() {
        assertEquals("text/csv", ConversationFilePolicy.effectiveMime("text/csv", "note.txt", TEXT));
        assertEquals("text/html", ConversationFilePolicy.effectiveMime("text/html", "note.txt", TEXT));
    }

    @Test
    public void genericMimeNormalizesOfficeAndPdfBySignature() {
        assertEquals(PPTX_MIME, ConversationFilePolicy.effectiveMime(OCTET, "阶段五验收.pptx", ZIP));
        assertEquals(DOCX_MIME, ConversationFilePolicy.effectiveMime(OCTET, "report.docx", ZIP));
        assertEquals(DOC_MIME, ConversationFilePolicy.effectiveMime(OCTET, "旧版说明.doc", OLE2));
        assertEquals(XLSX_MIME, ConversationFilePolicy.effectiveMime(OCTET, "budget.xlsx", ZIP));
        assertEquals(PDF_MIME, ConversationFilePolicy.effectiveMime(OCTET, "spec.pdf", PDF));

        // 空/空白/带参 generic MIME 与 octet-stream 等价。
        assertEquals(PDF_MIME, ConversationFilePolicy.effectiveMime(null, "spec.pdf", PDF));
        assertEquals(PPTX_MIME, ConversationFilePolicy.effectiveMime("   ", "deck.pptx", ZIP));
        assertEquals(PDF_MIME,
                ConversationFilePolicy.effectiveMime("application/octet-stream; charset=binary", "spec.pdf", PDF));
    }

    @Test
    public void genericMimeWithWrongOrMissingSignatureStaysOctetStream() {
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "fake.pptx", TEXT));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "fake.docx", OLE2));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "fake.doc", ZIP));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "fake.xlsx", new byte[0]));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "fake.pdf", TEXT));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "fake.pdf", new byte[0]));
    }

    @Test
    public void declaredOfficeOrPdfMimeWithMismatchedSignatureIsDowngraded() {
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(PPTX_MIME, "阶段五验收.pptx", TEXT));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(DOCX_MIME, "report.docx", OLE2));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(DOC_MIME, "旧版说明.doc", ZIP));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(XLSX_MIME, "budget.xlsx", TEXT));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(PDF_MIME, "spec.pdf", TEXT));

        // 大小写与参数不应绕过签名校验。
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime("APPLICATION/PDF", "spec.pdf", TEXT));
        assertEquals(OCTET,
                ConversationFilePolicy.effectiveMime("application/pdf; charset=binary", "spec.pdf", TEXT));
    }

    @Test
    public void declaredOfficeOrPdfMimeWithMatchingSignatureIsKept() {
        assertEquals(PPTX_MIME, ConversationFilePolicy.effectiveMime(PPTX_MIME, "阶段五验收.pptx", ZIP));
        assertEquals(DOCX_MIME, ConversationFilePolicy.effectiveMime(DOCX_MIME, "report.docx", ZIP));
        assertEquals(DOC_MIME, ConversationFilePolicy.effectiveMime(DOC_MIME, "旧版说明.doc", OLE2));
        assertEquals(XLSX_MIME, ConversationFilePolicy.effectiveMime(XLSX_MIME, "budget.xlsx", ZIP));
        // 签名匹配时保持声明原值（真实上传链路由 normalizeMime 先行小写）。
        assertEquals("APPLICATION/PDF",
                ConversationFilePolicy.effectiveMime("APPLICATION/PDF", "spec.pdf", PDF));
        assertEquals("application/pdf; charset=binary",
                ConversationFilePolicy.effectiveMime("application/pdf; charset=binary", "spec.pdf", PDF));
    }

    @Test
    public void officeAndPdfExtensionMatchingIsCaseInsensitive() {
        assertEquals(PPTX_MIME, ConversationFilePolicy.effectiveMime(OCTET, "阶段五验收.PPTX", ZIP));
        assertEquals(DOCX_MIME, ConversationFilePolicy.effectiveMime(OCTET, "REPORT.Docx", ZIP));
        assertEquals(DOC_MIME, ConversationFilePolicy.effectiveMime(OCTET, "旧版说明.DOC", OLE2));
        assertEquals(XLSX_MIME, ConversationFilePolicy.effectiveMime(OCTET, "BUDGET.XLSX", ZIP));
        assertEquals(PDF_MIME, ConversationFilePolicy.effectiveMime(OCTET, "SPEC.PDF", PDF));
    }

    @Test
    public void unknownOrUnsupportedOfficeExtensionStaysOctetStream() {
        // 未知扩展即使字节像 ZIP 也不猜类型。
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "archive.bin", ZIP));
        // .ppt/.xls 旧二进制没有 preview kind，按非目标保持 octet。
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "legacy.ppt", OLE2));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "legacy.xls", OLE2));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "macro.pptm", ZIP));
    }

    @Test
    public void declaredRasterImageSignatureBehaviorIsUnchanged() {
        assertEquals("image/png", ConversationFilePolicy.effectiveMime("image/png", "shot.png", PNG));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime("image/png", "shot.png", TEXT));
    }

    @Test
    public void unknownExtensionStaysOctetStream() {
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "archive.bin", TEXT));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "README", TEXT));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "setup.exe", TEXT));
    }

    @Test
    public void extensionMatchingIsCaseInsensitive() {
        assertEquals("text/plain", ConversationFilePolicy.effectiveMime(OCTET, "DRAG-A.TXT", TEXT));
        assertEquals("text/markdown", ConversationFilePolicy.effectiveMime(OCTET, "NOTES.Markdown", TEXT));
    }

    @Test
    public void genericTextWithInvalidUtf8FallsBackToOctetStream() {
        byte[] invalid = new byte[]{'h', 0, (byte) 0xC3};

        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "note.txt", invalid));
        assertEquals(OCTET, ConversationFilePolicy.effectiveMime(OCTET, "payload.json", invalid));
    }

    @Test
    public void normalizedTxtAndMarkdownProduceTextPreviewDescriptors() {
        ArtifactPreviewDescriptor txt = ConversationFilePolicy.previewDescriptor(
                record("note.txt", "text/plain"));
        ArtifactPreviewDescriptor markdown = ConversationFilePolicy.previewDescriptor(
                record("readme.md", "text/markdown"));
        ArtifactPreviewDescriptor unknown = ConversationFilePolicy.previewDescriptor(
                record("archive.bin", OCTET));

        assertNotNull(txt);
        assertEquals(ArtifactPreviewDescriptor.TEXT_KIND, txt.getKind());
        assertNotNull(markdown);
        assertEquals(ArtifactPreviewDescriptor.MARKDOWN_KIND, markdown.getKind());
        assertNull(unknown);
    }

    @Test
    public void uploadedPptxAndLegacyDocGetOfficePreviewWithinBudget() {
        ArtifactPreviewDescriptor pptx = ConversationFilePolicy.previewDescriptor(record(
                "阶段五验收.pptx",
                "application/vnd.openxmlformats-officedocument.presentationml.presentation", 128L));
        ArtifactPreviewDescriptor doc = ConversationFilePolicy.previewDescriptor(record(
                "旧版说明.doc", "application/msword", 128L));

        assertNotNull(pptx);
        assertEquals(ArtifactPreviewDescriptor.PPTX_KIND, pptx.getKind());
        assertNotNull(doc);
        assertEquals(ArtifactPreviewDescriptor.LEGACY_DOC_KIND, doc.getKind());

        // .docx 即使被误标 application/msword 也不能落 legacy-doc。
        assertNull(ConversationFilePolicy.previewDescriptor(record("report.docx", "application/msword", 128L)));
        // 超 office 预算返回 null，由前端显示仅下载。
        assertNull(ConversationFilePolicy.previewDescriptor(record(
                "阶段五验收.pptx",
                "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES + 1)));
    }

    @Test
    public void normalizedOfficeAndPdfProduceExpectedPreviewDescriptors() {
        assertPreviewKind("pptx", ArtifactPreviewDescriptor.PPTX_KIND, "阶段五验收.pptx", ZIP);
        assertPreviewKind("docx", ArtifactPreviewDescriptor.DOCX_KIND, "report.docx", ZIP);
        assertPreviewKind("legacy-doc", ArtifactPreviewDescriptor.LEGACY_DOC_KIND, "旧版说明.doc", OLE2);
        assertPreviewKind("spreadsheet", ArtifactPreviewDescriptor.SPREADSHEET_KIND, "budget.xlsx", ZIP);
        assertPreviewKind("pdf", ArtifactPreviewDescriptor.PDF_KIND, "spec.pdf", PDF);
    }

    @Test
    public void mismatchedDeclaredOfficeMimeHasNoPreviewDescriptor() {
        String mime = ConversationFilePolicy.effectiveMime(PPTX_MIME, "阶段五验收.pptx", TEXT);

        assertEquals(OCTET, mime);
        assertNull(ConversationFilePolicy.previewDescriptor(record("阶段五验收.pptx", mime)));
    }

    @Test
    public void officeAndPdfPreviewDescriptorsRespectSizeBudgets() {
        long officeLimit = ArtifactPreviewPolicy.OFFICE_PREVIEW_LIMIT_BYTES;
        assertEquals(ArtifactPreviewDescriptor.PPTX_KIND, ConversationFilePolicy.previewDescriptor(
                record("阶段五验收.pptx", PPTX_MIME, officeLimit)).getKind());
        assertNull(ConversationFilePolicy.previewDescriptor(
                record("阶段五验收.pptx", PPTX_MIME, officeLimit + 1)));
        assertEquals(ArtifactPreviewDescriptor.DOCX_KIND, ConversationFilePolicy.previewDescriptor(
                record("report.docx", DOCX_MIME, officeLimit)).getKind());
        assertNull(ConversationFilePolicy.previewDescriptor(record("report.docx", DOCX_MIME, officeLimit + 1)));
        assertEquals(ArtifactPreviewDescriptor.LEGACY_DOC_KIND, ConversationFilePolicy.previewDescriptor(
                record("旧版说明.doc", DOC_MIME, officeLimit)).getKind());
        assertNull(ConversationFilePolicy.previewDescriptor(
                record("旧版说明.doc", DOC_MIME, officeLimit + 1)));
        assertEquals(ArtifactPreviewDescriptor.SPREADSHEET_KIND, ConversationFilePolicy.previewDescriptor(
                record("budget.xlsx", XLSX_MIME, officeLimit)).getKind());
        assertNull(ConversationFilePolicy.previewDescriptor(record("budget.xlsx", XLSX_MIME, officeLimit + 1)));

        long pdfLimit = ArtifactPreviewPolicy.PDF_PREVIEW_LIMIT_BYTES;
        assertEquals(ArtifactPreviewDescriptor.PDF_KIND, ConversationFilePolicy.previewDescriptor(
                record("spec.pdf", PDF_MIME, pdfLimit)).getKind());
        assertNull(ConversationFilePolicy.previewDescriptor(record("spec.pdf", PDF_MIME, pdfLimit + 1)));
    }

    private void assertPreviewKind(String label, String expectedKind, String name, byte[] signature) {
        String mime = ConversationFilePolicy.effectiveMime(OCTET, name, signature);
        ArtifactPreviewDescriptor descriptor = ConversationFilePolicy.previewDescriptor(record(name, mime));

        assertNotNull(label, descriptor);
        assertEquals(label, expectedKind, descriptor.getKind());
        assertEquals(label, ArtifactPreviewDescriptor.V1, descriptor.getSchemaVersion());
    }

    private ConversationFileRecord record(String name, String mime) {
        return record(name, mime, TEXT.length);
    }

    private ConversationFileRecord record(String name, String mime, long size) {
        return new ConversationFileRecord("file-1", "session-1", name, mime, size,
                "hash", "local", "key", "READY", Instant.EPOCH, null);
    }
}
