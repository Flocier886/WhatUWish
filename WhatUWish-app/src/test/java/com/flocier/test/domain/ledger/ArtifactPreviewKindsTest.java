package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.artifact.content.ArtifactAccessSubject;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.ArtifactContentRemover;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewPolicy;
import com.flocier.domain.agent.artifact.content.ArtifactStoredContent;
import com.flocier.domain.agent.artifact.content.UserAwareArtifactAccessAuthorizer;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.workspace.WorkspaceArtifactRegistrationService;
import com.flocier.domain.agent.runtime.workspace.WorkspaceOutputPersistence;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.artifact.adapter.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentStore;
import com.flocier.types.artifact.exception.ArtifactContentAccessException;
import com.flocier.types.artifact.model.ArtifactAccessState;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.springframework.test.util.ReflectionTestUtils;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

/** T-20261212-135：新增预览 kind 的推断、声明校验、两条登记路径一致性与读取期内容复核。 */
public class ArtifactPreviewKindsTest {
    private static final byte[] SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\"><rect/></svg>"
            .getBytes(StandardCharsets.UTF_8);
    private static final byte[] MP4 = new byte[]{0, 0, 0, 0x18, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm'};
    private static final byte[] WEBM = new byte[]{0x1A, 0x45, (byte) 0xDF, (byte) 0xA3, 1, 2, 3, 4};
    private static final byte[] MP3 = "ID3\u0004\u0000".getBytes(StandardCharsets.ISO_8859_1);
    private static final byte[] WAV = {'R', 'I', 'F', 'F', 0, 0, 0, 0, 'W', 'A', 'V', 'E', 1, 2};
    private static final byte[] OGG = "OggS\u0000\u0002".getBytes(StandardCharsets.ISO_8859_1);
    private static final byte[] GLB = "glTF\u0002\u0000\u0000\u0000".getBytes(StandardCharsets.ISO_8859_1);
    private static final byte[] GLTF = "{\"asset\":{\"version\":\"2.0\"},\"scenes\":[]}"
            .getBytes(StandardCharsets.UTF_8);
    private static final byte[] JSON = "{\"ok\":true}".getBytes(StandardCharsets.UTF_8);
    private static final byte[] PYTHON = "print('hi')\n".getBytes(StandardCharsets.UTF_8);
    private static final byte[] TYPESCRIPT = "const x: number = 1;\n".getBytes(StandardCharsets.UTF_8);
    private static final byte[] DIFF = ("--- a/notes.md\n+++ b/notes.md\n@@ -1,1 +1,1 @@\n"
            + "-old\n+new\n").getBytes(StandardCharsets.UTF_8);
    private static final byte[] PATCH = ("From 1234567890abcdef Mon Sep 17 00:00:00 2001\n"
            + "Subject: [PATCH] fix title\n\n---\n src/Main.java | 2 +-\n").getBytes(StandardCharsets.UTF_8);

    @Rule
    public TemporaryFolder temporary = new TemporaryFolder();

    @Test
    public void inferAcceptsEachNewKindOnlyWithMatchingMimeExtensionAndSignature() {
        assertKind("svg", null, ArtifactPreviewPolicy.infer("image/svg+xml", "figure.svg", SVG));
        assertKind("video", null, ArtifactPreviewPolicy.infer("video/mp4", "clip.mp4", MP4));
        assertKind("video", null, ArtifactPreviewPolicy.infer("video/webm", "clip.webm", WEBM));
        assertKind("audio", null, ArtifactPreviewPolicy.infer("audio/mpeg", "voice.mp3", MP3));
        assertKind("audio", null, ArtifactPreviewPolicy.infer("audio/wav", "voice.wav", WAV));
        assertKind("audio", null, ArtifactPreviewPolicy.infer("audio/ogg", "voice.ogg", OGG));
        assertKind("audio", null, ArtifactPreviewPolicy.infer("audio/mp4", "voice.m4a", MP4));
        assertKind("json", null, ArtifactPreviewPolicy.infer("application/json", "data.json", JSON));
        assertKind("json", null, ArtifactPreviewPolicy.infer("text/json", "data.json", JSON));
        assertKind("model3d", null, ArtifactPreviewPolicy.infer("model/gltf-binary", "scene.glb", GLB));
        assertKind("model3d", null, ArtifactPreviewPolicy.infer("application/octet-stream", "scene.glb", GLB));
        assertKind("model3d", null, ArtifactPreviewPolicy.infer("model/gltf+json", "scene.gltf", GLTF));
        assertKind("model3d", null, ArtifactPreviewPolicy.infer("application/json", "scene.gltf", GLTF));

        ArtifactPreviewDescriptor python = ArtifactPreviewPolicy.infer("text/plain", "main.py", PYTHON);
        assertKind("code", "python", python);
        ArtifactPreviewDescriptor objectStreamCode =
                ArtifactPreviewPolicy.infer("application/octet-stream", "main.py", PYTHON);
        assertKind("code", "python", objectStreamCode);
        assertKind("code", "typescript",
                ArtifactPreviewPolicy.infer("text/plain", "app.ts", TYPESCRIPT));
    }

    @Test
    public void diffAndPatchInferAsCodeLanguageWithinUtf8AndBudget() {
        assertKind("code", "diff", ArtifactPreviewPolicy.infer("text/plain", "changes.diff", DIFF));
        assertKind("code", "patch", ArtifactPreviewPolicy.infer("text/plain", "fix.patch", PATCH));
        // 大小写不敏感；octet-stream 仍按扩展名进入 code 家族（与既有 .py/.ts 一致）。
        assertKind("code", "diff", ArtifactPreviewPolicy.infer("application/octet-stream", "CHANGES.DIFF", DIFF));
        assertKind("code", "patch", ArtifactPreviewPolicy.infer("application/octet-stream", "FIX.PATCH", PATCH));
        assertEquals("diff", ArtifactPreviewPolicy.languageFor("changes.diff"));
        assertEquals("patch", ArtifactPreviewPolicy.languageFor("fix.patch"));
        // canonicalMime 之前对 .diff/.patch 返回 null，登记路径会丢失预览；现已收敛为 text/plain。
        assertEquals("text/plain", ArtifactPreviewPolicy.canonicalMime("changes.diff", DIFF));
        assertEquals("text/plain", ArtifactPreviewPolicy.canonicalMime("fix.patch", PATCH));
        assertEquals("application/octet-stream",
                ArtifactPreviewPolicy.canonicalMime("changes.diff", new byte[]{(byte) 0xC3, 0x28}));

        // 未声明回退：只按 MIME + 扩展名 + 预算。
        assertEquals(ArtifactPreviewDescriptor.codeV1("diff"), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "changes.diff", 1L));
        assertEquals(ArtifactPreviewDescriptor.codeV1("patch"), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "fix.patch", 1L));
        assertEquals(ArtifactPreviewDescriptor.codeV1("diff"), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "changes.diff",
                ArtifactPreviewPolicy.CODE_PREVIEW_LIMIT_BYTES));
        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE,
                "text/plain", "changes.diff", ArtifactPreviewPolicy.CODE_PREVIEW_LIMIT_BYTES + 1));
        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE,
                "text/plain", "fix.patch", ArtifactPreviewPolicy.CODE_PREVIEW_LIMIT_BYTES + 1));
    }

    @Test
    public void diffAndPatchInferRejectsOversizeNonUtf8AndEmptyContent() {
        byte[] oversize = new byte[(int) ArtifactPreviewPolicy.CODE_PREVIEW_LIMIT_BYTES + 1];
        java.util.Arrays.fill(oversize, (byte) 'a');
        assertNull(ArtifactPreviewPolicy.infer("text/plain", "changes.diff", oversize));
        assertNull(ArtifactPreviewPolicy.infer("text/plain", "fix.patch", oversize));

        byte[] invalidUtf8 = new byte[]{(byte) 0xC3, 0x28};
        assertNull(ArtifactPreviewPolicy.infer("text/plain", "changes.diff", invalidUtf8));
        assertNull(ArtifactPreviewPolicy.infer("text/plain", "fix.patch", invalidUtf8));
        assertNull(ArtifactPreviewPolicy.infer("text/plain", "changes.diff", new byte[0]));
        // 既有扩展回归：不允许因新增映射而改变既有语言/kind。
        assertKind("code", "python", ArtifactPreviewPolicy.infer("text/plain", "main.py", PYTHON));
        assertKind("code", "typescript", ArtifactPreviewPolicy.infer("text/plain", "app.ts", TYPESCRIPT));
        assertEquals(ArtifactPreviewDescriptor.markdownV1(),
                ArtifactPreviewPolicy.infer("text/markdown", "notes.md", DIFF));
    }

    @Test
    public void declaredCodeLanguageDiffAndPatchFollowsExistingWhitelistSemantics() {
        assertKind("code", "diff", ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "changes.diff", 1L,
                new ArtifactPreviewDescriptor("code", "v1", Map.of("language", "diff"))));
        assertKind("code", "patch", ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "fix.patch", 1L,
                new ArtifactPreviewDescriptor("code", "v1", Map.of("language", "patch"))));
        // 既有声明白名单语义：白名单内语言优先于扩展名（diff/patch 现为合法声明值）。
        assertKind("code", "diff", ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "main.ts", 1L,
                new ArtifactPreviewDescriptor("code", "v1", Map.of("language", "diff"))));
        // 非白名单声明仍回退到扩展名，不放松为任意字符串。
        assertKind("code", "typescript", ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "main.ts", 1L,
                new ArtifactPreviewDescriptor("code", "v1", Map.of("language", "evil<script>"))));
        assertKind("code", "diff", ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "changes.diff", 1L,
                new ArtifactPreviewDescriptor("code", "v1", Map.of("language", "evil<script>"))));
        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE,
                "text/plain", "changes.diff", ArtifactPreviewPolicy.CODE_PREVIEW_LIMIT_BYTES + 1,
                new ArtifactPreviewDescriptor("code", "v1", Map.of("language", "diff"))));
    }

    @Test
    public void inferRejectsWrongMimeWrongExtensionWrongMagicAndNonUtf8Text() {
        // 错误 MIME：不得被推断为目标新 kind（text/plain 仍可按既有 text 预览）。
        assertNotKind("svg", ArtifactPreviewPolicy.infer("text/plain", "figure.svg", SVG));
        assertNull(ArtifactPreviewPolicy.infer("video/webm", "clip.mp4", MP4));
        assertNull(ArtifactPreviewPolicy.infer("application/octet-stream", "data.json", JSON));
        assertNull(ArtifactPreviewPolicy.infer("application/json", "main.py", PYTHON));
        assertNull(ArtifactPreviewPolicy.infer("application/json", "scene.glb", GLB));
        // 错误扩展名
        assertNull(ArtifactPreviewPolicy.infer("image/svg+xml", "figure.png", SVG));
        assertNull(ArtifactPreviewPolicy.infer("video/mp4", "clip.webm", MP4));
        assertNull(ArtifactPreviewPolicy.infer("audio/mpeg", "voice.wav", MP3));
        assertNull(ArtifactPreviewPolicy.infer("model/gltf-binary", "scene.gltf", GLB));
        // 错误魔数 / 内容签名
        assertNull(ArtifactPreviewPolicy.infer("image/svg+xml", "figure.svg", "<html></html>".getBytes(StandardCharsets.UTF_8)));
        assertNull(ArtifactPreviewPolicy.infer("image/svg+xml", "figure.svg", new byte[]{'<', 's', 'v', 'g', 0}));
        assertNull(ArtifactPreviewPolicy.infer("video/mp4", "clip.mp4", new byte[]{0, 0, 0, 0, 'x', 'x', 'x', 'x'}));
        assertNull(ArtifactPreviewPolicy.infer("audio/mpeg", "voice.mp3", new byte[]{0, 1, 2, 3}));
        assertNull(ArtifactPreviewPolicy.infer("audio/wav", "voice.wav", "RIFF0000NOPE".getBytes(StandardCharsets.US_ASCII)));
        assertNull(ArtifactPreviewPolicy.infer("model/gltf-binary", "scene.glb", "nope".getBytes(StandardCharsets.UTF_8)));
        assertNull(ArtifactPreviewPolicy.infer("model/gltf+json", "scene.gltf",
                "{\"scenes\":[]}".getBytes(StandardCharsets.UTF_8)));
        // 二进制 kind 的非 UTF-8 字节同样不能通过签名校验。
        byte[] nonUtf8Bytes = new byte[]{(byte) 0xC3, 0x28, 0x00, 0x01};
        assertNull(ArtifactPreviewPolicy.infer("video/mp4", "clip.mp4", nonUtf8Bytes));
        assertNull(ArtifactPreviewPolicy.infer("audio/ogg", "voice.ogg", nonUtf8Bytes));
        assertNull(ArtifactPreviewPolicy.infer("model/gltf-binary", "scene.glb", nonUtf8Bytes));
        // 非 UTF-8 / NUL
        byte[] invalidUtf8 = new byte[]{(byte) 0xC3, 0x28};
        assertNull(ArtifactPreviewPolicy.infer("application/json", "data.json", invalidUtf8));
        assertNull(ArtifactPreviewPolicy.infer("text/plain", "main.py", invalidUtf8));
        assertNull(ArtifactPreviewPolicy.infer("image/svg+xml", "figure.svg", invalidUtf8));
        // 空内容
        assertNull(ArtifactPreviewPolicy.infer("image/svg+xml", "figure.svg", new byte[0]));
    }

    @Test
    public void describeUndeclaredFallsBackForNewKindsButNeverExceedsBudgets() {
        assertEquals(ArtifactPreviewDescriptor.svgV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "image/svg+xml", "figure.svg", 1L));
        assertEquals(ArtifactPreviewDescriptor.videoV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "video/webm", "clip.webm", 1L));
        assertEquals(ArtifactPreviewDescriptor.audioV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "audio/ogg", "voice.ogg", 1L));
        assertEquals(ArtifactPreviewDescriptor.jsonV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/json", "data.json", 1L));
        assertEquals(ArtifactPreviewDescriptor.model3dV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "model/gltf+json", "scene.gltf", 1L));
        assertEquals(ArtifactPreviewDescriptor.codeV1("python"), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "main.py", 1L));
        assertEquals(ArtifactPreviewDescriptor.codeV1("typescript"), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "application/octet-stream", "app.ts", 1L));

        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE,
                "image/svg+xml", "figure.svg", ArtifactPreviewPolicy.SVG_PREVIEW_LIMIT_BYTES + 1));
        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE,
                "video/mp4", "clip.mp4", ArtifactPreviewPolicy.VIDEO_PREVIEW_LIMIT_BYTES + 1));
        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE,
                "audio/mpeg", "voice.mp3", ArtifactPreviewPolicy.AUDIO_PREVIEW_LIMIT_BYTES + 1));
        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE,
                "application/json", "data.json", ArtifactPreviewPolicy.JSON_PREVIEW_LIMIT_BYTES + 1));
        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE,
                "model/gltf-binary", "scene.glb", ArtifactPreviewPolicy.MODEL3D_PREVIEW_LIMIT_BYTES + 1));
        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE,
                "text/plain", "main.py", ArtifactPreviewPolicy.CODE_PREVIEW_LIMIT_BYTES + 1));
        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.NOT_FOUND,
                "image/svg+xml", "figure.svg", 1L));
        // 旧 kind 边界不降级
        assertEquals(ArtifactPreviewDescriptor.markdownV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/markdown", "notes.md", 1L));
        assertEquals(ArtifactPreviewDescriptor.pptxV1(), ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, ArtifactPreviewPolicy.PPTX_MIME, "deck.pptx", 1L));
    }

    @Test
    public void describeDeclaredValidatesNewKindsAndOnlyPassesControlledParams() {
        Map<String, Object> declaredPython = Map.of("language", "python");
        ArtifactPreviewDescriptor code = ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "main.py", 1L,
                new ArtifactPreviewDescriptor("code", "v1", declaredPython));
        assertKind("code", "python", code);

        // 非法声明语言回退到扩展名，不透传任意字符串。
        ArtifactPreviewDescriptor sanitized = ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "text/plain", "main.py", 1L,
                new ArtifactPreviewDescriptor("code", "v1", Map.of("language", "evil<script>")));
        assertKind("code", "python", sanitized);

        // 非 code 新 kind 不保留声明 params。
        ArtifactPreviewDescriptor svg = ArtifactPreviewPolicy.describe(
                ArtifactAccessState.AVAILABLE, "image/svg+xml", "figure.svg", 1L,
                new ArtifactPreviewDescriptor("svg", "v1", Map.of("x", 1)));
        assertKind("svg", null, svg);
        assertEquals(Map.of(), svg.getParams());

        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE,
                "image/svg+xml", "figure.png", 1L,
                new ArtifactPreviewDescriptor("svg", "v1", Map.of())));
        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE,
                "video/mp4", "clip.mp4", ArtifactPreviewPolicy.VIDEO_PREVIEW_LIMIT_BYTES + 1,
                new ArtifactPreviewDescriptor("video", "v1", Map.of())));
        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE,
                "application/json", "data.json", 1L,
                new ArtifactPreviewDescriptor("code", "v1", Map.of())));
        assertNull(ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE,
                "image/svg+xml", "figure.svg", 1L,
                new ArtifactPreviewDescriptor("svg", "v2", Map.of())));
    }

    @Test
    public void previewContentTypeIsCanonicalAndNeverFallsBackToHtml() {
        assertEquals("image/svg+xml", ArtifactPreviewPolicy.previewContentType(
                ArtifactPreviewDescriptor.svgV1(), "application/octet-stream", "figure.svg"));
        assertEquals("video/mp4", ArtifactPreviewPolicy.previewContentType(
                ArtifactPreviewDescriptor.videoV1(), "application/octet-stream", "clip.mp4"));
        assertEquals("video/webm", ArtifactPreviewPolicy.previewContentType(
                ArtifactPreviewDescriptor.videoV1(), "application/octet-stream", "clip.webm"));
        assertEquals("audio/mpeg", ArtifactPreviewPolicy.previewContentType(
                ArtifactPreviewDescriptor.audioV1(), "application/octet-stream", "voice.mp3"));
        assertEquals("audio/wav", ArtifactPreviewPolicy.previewContentType(
                ArtifactPreviewDescriptor.audioV1(), "application/octet-stream", "voice.wav"));
        assertEquals("audio/ogg", ArtifactPreviewPolicy.previewContentType(
                ArtifactPreviewDescriptor.audioV1(), "application/octet-stream", "voice.ogg"));
        assertEquals("audio/mp4", ArtifactPreviewPolicy.previewContentType(
                ArtifactPreviewDescriptor.audioV1(), "application/octet-stream", "voice.m4a"));
        assertEquals("model/gltf-binary", ArtifactPreviewPolicy.previewContentType(
                ArtifactPreviewDescriptor.model3dV1(), "application/octet-stream", "scene.glb"));
        assertEquals("model/gltf+json", ArtifactPreviewPolicy.previewContentType(
                ArtifactPreviewDescriptor.model3dV1(), "application/json", "scene.gltf"));
        assertFalse(ArtifactPreviewPolicy.previewContentType(
                ArtifactPreviewDescriptor.svgV1(), "image/svg+xml", "figure.svg").contains("text/html"));
    }

    @Test
    public void registrationAndPersistenceProduceSameDescriptorForSameBytes() throws Exception {
        Map<String, byte[]> files = new LinkedHashMap<>();
        files.put("figure.svg", SVG);
        files.put("clip.mp4", MP4);
        files.put("voice.mp3", MP3);
        files.put("data.json", JSON);
        files.put("main.py", PYTHON);
        files.put("scene.glb", GLB);
        files.put("scene.gltf", GLTF);

        Path root = temporary.newFolder("shared-root").toPath();
        Files.createDirectories(root.resolve("outputs"));
        for (Map.Entry<String, byte[]> file : files.entrySet()) {
            Files.write(root.resolve("outputs").resolve(file.getKey()), file.getValue());
        }

        WorkspaceOutputPersistence persistence = new WorkspaceOutputPersistence(
                write -> new ArtifactStoredContent(write.getContent().length),
                org.mockito.Mockito.mock(ArtifactContentRemover.class),
                "local_artifact_storage", "");
        List<Map<String, Object>> outputs = files.keySet().stream()
                .map(name -> Map.<String, Object>of("artifactId", "id-" + name.replace('.', '-'),
                        "fileName", name, "relativePath", "outputs/" + name))
                .toList();
        List<Map<String, Object>> persisted = persistence.persist(outputs, root.toString(), "excel_generator");
        assertEquals(files.size(), persisted.size());

        WorkspaceArtifactRegistrationService registration = new WorkspaceArtifactRegistrationService(
                null, null, null, null, null, null, null, RuntimeEventPublisher.noop(),
                "local_artifact_storage", "");

        for (int index = 0; index < files.size(); index++) {
            String fileName = persisted.get(index).get("fileName").toString();
            byte[] content = files.get(fileName);
            Path path = root.resolve("outputs").resolve(fileName);
            String canonicalMime = ReflectionTestUtils.invokeMethod(registration, "safeMime", path, content);
            assertNotNull(canonicalMime);
            Map<String, Object> metadata = ReflectionTestUtils.invokeMethod(
                    registration, "metadata", "outputs/" + fileName, fileName, canonicalMime, content);
            assertNotNull(metadata);
            Map<String, Object> registrationPreview = preview(metadata);
            Map<String, Object> persistencePreview = preview((Map<?, ?>) persisted.get(index).get("metadata"));
            assertEquals("descriptor mismatch for " + fileName, registrationPreview, persistencePreview);
            assertEquals(canonicalMime, persisted.get(index).get("mimeType"));
        }
    }

    @Test
    public void contentAccessServesNewKindsWithContentTypeAndRejectsForgedBytes() throws Exception {
        InMemoryArtifactLedgerRepository repository = new InMemoryArtifactLedgerRepository();
        write("run-a/session-a/figure.svg", SVG);
        repository.save(artifact("figure", "run-a", "figure.svg", "image/svg+xml",
                "{\"preview\":{\"kind\":\"svg\",\"schemaVersion\":\"v1\"}}"));
        write("run-a/session-a/clip.mp4", MP4);
        repository.save(artifact("video", "run-a", "clip.mp4", "video/mp4",
                "{\"preview\":{\"kind\":\"video\",\"schemaVersion\":\"v1\"}}"));
        write("run-a/session-a/voice.mp3", MP3);
        repository.save(artifact("audio", "run-a", "voice.mp3", "audio/mpeg",
                "{\"preview\":{\"kind\":\"audio\",\"schemaVersion\":\"v1\"}}"));
        write("run-a/session-a/scene.glb", GLB);
        repository.save(artifact("glb", "run-a", "scene.glb", "application/octet-stream",
                "{\"preview\":{\"kind\":\"model3d\",\"schemaVersion\":\"v1\"}}"));
        write("run-a/session-a/scene.gltf", GLTF);
        repository.save(artifact("gltf", "run-a", "scene.gltf", "application/json",
                "{\"preview\":{\"kind\":\"model3d\",\"schemaVersion\":\"v1\"}}"));
        write("run-a/session-a/data.json", JSON);
        repository.save(artifact("json", "run-a", "data.json", "application/json",
                "{\"preview\":{\"kind\":\"json\",\"schemaVersion\":\"v1\"}}"));
        write("run-a/session-a/main.py", PYTHON);
        repository.save(artifact("code", "run-a", "main.py", "text/plain",
                "{\"preview\":{\"kind\":\"code\",\"schemaVersion\":\"v1\",\"params\":{\"language\":\"python\"}}}"));
        // 未声明历史产物也必须能按新 kind 预览。
        write("run-a/session-a/legacy.json", JSON);
        ArtifactLedgerEntity legacy = artifact("legacy", "run-a", "legacy.json", "application/json", null);
        repository.save(legacy);
        // 伪造字节：声明为视频但魔数不符。
        write("run-a/session-a/forged.mp4", "not a video".getBytes(StandardCharsets.UTF_8));
        repository.save(artifact("forged", "run-a", "forged.mp4", "video/mp4",
                "{\"preview\":{\"kind\":\"video\",\"schemaVersion\":\"v1\"}}"));

        ArtifactContentAccessService service = service(repository);
        ArtifactAccessSubject subject = ArtifactAccessSubject.localTrustedSubject();

        assertBinaryType(service, "figure", "image/svg+xml", SVG, subject);
        assertBinaryType(service, "video", "video/mp4", MP4, subject);
        assertBinaryType(service, "audio", "audio/mpeg", MP3, subject);
        assertBinaryType(service, "glb", "model/gltf-binary", GLB, subject);
        assertBinaryType(service, "gltf", "model/gltf+json", GLTF, subject);

        ArtifactContentAccessService.ArtifactPreview json = service.preview("run-a", "json", subject);
        assertFalse(json.isBinary());
        assertEquals("{\"ok\":true}", json.getText());
        ArtifactContentAccessService.ArtifactPreview code = service.preview("run-a", "code", subject);
        assertFalse(code.isBinary());
        assertEquals("python", code.getDescriptor().getParams().get("language"));

        ArtifactDeliveryFile legacyMetadata = service.metadata("run-a", "legacy", subject);
        assertTrue(legacyMetadata.isPreviewSupported());
        assertEquals("json", legacyMetadata.getPreview().getKind());

        ArtifactContentAccessException forged = assertThrows(ArtifactContentAccessException.class,
                () -> service.preview("run-a", "forged", subject));
        assertEquals(ArtifactAccessState.UNAVAILABLE, forged.getState());
        assertFalse(forged.getMessage().contains("forged.mp4"));
    }

    private void assertBinaryType(ArtifactContentAccessService service, String artifactId, String mime,
                                  byte[] expected, ArtifactAccessSubject subject) throws Exception {
        ArtifactContentAccessService.ArtifactPreview preview = service.preview("run-a", artifactId, subject);
        assertTrue(preview.isBinary());
        assertEquals(mime, preview.getMimeType());
        try (var stream = preview.getStream()) {
            assertArrayEquals(expected, stream.readAllBytes());
        }
    }

    private static void assertNotKind(String kind, ArtifactPreviewDescriptor descriptor) {
        assertTrue(descriptor == null || !kind.equals(descriptor.getKind()));
    }

    private static void assertKind(String kind, String language, ArtifactPreviewDescriptor descriptor) {
        assertNotNull("expected preview kind " + kind, descriptor);
        assertEquals(kind, descriptor.getKind());
        assertEquals(ArtifactPreviewDescriptor.V1, descriptor.getSchemaVersion());
        if (language == null) {
            assertEquals(Map.of(), descriptor.getParams());
        } else {
            assertEquals(language, descriptor.getParams().get("language"));
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> preview(Map<?, ?> metadata) {
        return (Map<String, Object>) metadata.get("preview");
    }

    private Path root() {
        return temporary.getRoot().toPath();
    }

    private void write(String key, byte[] content) throws Exception {
        Path target = root().resolve(key);
        Files.createDirectories(target.getParent());
        Files.write(target, content);
    }

    private ArtifactContentAccessService service(IArtifactLedgerRepository repository) {
        return new ArtifactContentAccessService(repository, new UserAwareArtifactAccessAuthorizer(),
                new RoutingArtifactContentStore(List.of(new LocalArtifactContentStoreBackend(root().toString()))),
                new InMemoryRunLedgerRepository(), new InMemorySessionLedgerRepository(),
                new InMemoryConversationFileRepository());
    }

    private ArtifactLedgerEntity artifact(String artifactId, String runId, String fileName,
                                           String mimeType, String metadataJson) {
        return ArtifactLedgerEntity.builder()
                .runId(runId).sessionId("session-a").artifactId(artifactId)
                .artifactName(fileName).fileName(fileName).artifactType("file").artifactRole("output")
                .visibility("visible").storageType("file_ref")
                .storageKey("run-a/session-a/" + fileName).storageRef("run-a/session-a/" + fileName)
                .mimeType(mimeType).metadataJson(metadataJson).deleted(0).build();
    }
}
