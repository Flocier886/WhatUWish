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
    private static final String OCTET = "application/octet-stream";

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
    public void declaredSpecificMimeIsNeverOverridden() {
        assertEquals("text/csv", ConversationFilePolicy.effectiveMime("text/csv", "note.txt", TEXT));
        assertEquals("text/html", ConversationFilePolicy.effectiveMime("text/html", "note.txt", TEXT));
        assertEquals("application/pdf", ConversationFilePolicy.effectiveMime("application/pdf", "note.txt", TEXT));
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

    private ConversationFileRecord record(String name, String mime) {
        return record(name, mime, TEXT.length);
    }

    private ConversationFileRecord record(String name, String mime, long size) {
        return new ConversationFileRecord("file-1", "session-1", name, mime, size,
                "hash", "local", "key", "READY", Instant.EPOCH, null);
    }
}
