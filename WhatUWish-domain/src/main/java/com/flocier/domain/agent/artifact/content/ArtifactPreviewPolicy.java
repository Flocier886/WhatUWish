package com.flocier.domain.agent.artifact.content;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.types.artifact.model.ArtifactAccessState;

import org.apache.commons.lang3.StringUtils;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Artifact 预览格式、访问状态和大小预算的唯一判定策略。 */
public final class ArtifactPreviewPolicy {
    /** 文本预览在内存中读取，维持较小预算以避免长文直接进入 Reader 请求。 */
    public static final long PREVIEW_LIMIT_BYTES = 64L * 1024L;
    /**
     * 图片预览使用受控二进制流，不会作为文本一次性读入内存；单独保留更贴近正式图片交付的大小预算。
     * 超出预算的图片仍可下载，但不进入内联预览，避免异常大对象长期占用浏览器 Reader。
     */
    public static final long IMAGE_PREVIEW_LIMIT_BYTES = 20L * 1024L * 1024L;
    public static final long PDF_PREVIEW_LIMIT_BYTES = 20L * 1024L * 1024L;
    public static final long OFFICE_PREVIEW_LIMIT_BYTES = 10L * 1024L * 1024L;
    public static final String PPTX_MIME =
            "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    public static final String LEGACY_DOC_MIME = "application/msword";
    public static final long CSV_PREVIEW_LIMIT_BYTES = 2L * 1024L * 1024L;
    /** 完整 HTML 页面可能包含内联样式和脚本；Reader 仍在隔离 iframe 内运行。 */
    public static final long HTML_PREVIEW_LIMIT_BYTES = 1024L * 1024L;
    /** 新增预览家族：上限只作用于预览，不影响下载。 */
    public static final long SVG_PREVIEW_LIMIT_BYTES = 5L * 1024L * 1024L;
    public static final long VIDEO_PREVIEW_LIMIT_BYTES = 64L * 1024L * 1024L;
    public static final long AUDIO_PREVIEW_LIMIT_BYTES = 32L * 1024L * 1024L;
    public static final long JSON_PREVIEW_LIMIT_BYTES = 2L * 1024L * 1024L;
    public static final long CODE_PREVIEW_LIMIT_BYTES = 512L * 1024L;
    public static final long MODEL3D_PREVIEW_LIMIT_BYTES = 32L * 1024L * 1024L;

    public static final String SVG_MIME = "image/svg+xml";
    public static final String MP4_MIME = "video/mp4";
    public static final String WEBM_MIME = "video/webm";
    public static final String MP3_MIME = "audio/mpeg";
    public static final String WAV_MIME = "audio/wav";
    public static final String OGG_MIME = "audio/ogg";
    public static final String M4A_MIME = "audio/mp4";
    public static final String GLB_MIME = "model/gltf-binary";
    public static final String GLTF_MIME = "model/gltf+json";

    /**
     * 代码语言只来自固定扩展名映射；声明值不在此集合内时回退到扩展名，绝不透传任意字符串。
     */
    private static final Map<String, String> CODE_LANGUAGES;
    private static final Set<String> DECLARABLE_LANGUAGES;

    static {
        Map<String, String> languages = new LinkedHashMap<>();
        languages.put(".ts", "typescript");
        languages.put(".tsx", "tsx");
        languages.put(".js", "javascript");
        languages.put(".jsx", "jsx");
        languages.put(".py", "python");
        languages.put(".java", "java");
        languages.put(".kt", "kotlin");
        languages.put(".go", "go");
        languages.put(".rs", "rust");
        languages.put(".sql", "sql");
        languages.put(".sh", "bash");
        languages.put(".css", "css");
        languages.put(".scss", "scss");
        languages.put(".yaml", "yaml");
        languages.put(".yml", "yaml");
        languages.put(".toml", "toml");
        languages.put(".xml", "xml");
        languages.put(".ini", "ini");
        languages.put(".conf", "ini");
        languages.put(".gradle", "gradle");
        languages.put(".properties", "properties");
        // 真实 diff/patch 产物按源码文本预览，前端按 language/文件名分派 DiffRenderer（T-20261212-149）。
        languages.put(".diff", "diff");
        languages.put(".patch", "patch");
        CODE_LANGUAGES = Map.copyOf(languages);
        DECLARABLE_LANGUAGES = Set.copyOf(languages.values());
    }

    private ArtifactPreviewPolicy() {
    }

    public static ArtifactPreviewDescriptor describe(ArtifactAccessState accessState, String mimeType,
                                                     String fileName, Long size) {
        // 文本（Markdown）预算只作用于文本分支；Office 等二进制预览各用自己的预算，
        // 不能在进入格式分支前用 64KiB 统一拦截。
        if (isMarkdown(mimeType, fileName)) {
            return isAvailableSize(accessState, size, PREVIEW_LIMIT_BYTES)
                    ? ArtifactPreviewDescriptor.markdownV1() : null;
        }
        if (isPptx(mimeType, fileName)) {
            return isAvailableSize(accessState, size, OFFICE_PREVIEW_LIMIT_BYTES)
                    ? ArtifactPreviewDescriptor.pptxV1() : null;
        }
        if (isLegacyDoc(mimeType, fileName)) {
            return isAvailableSize(accessState, size, OFFICE_PREVIEW_LIMIT_BYTES)
                    ? ArtifactPreviewDescriptor.legacyDocV1() : null;
        }
        // 新增 kind 的无声明回退：只按 MIME + 扩展名 + 预算判定；读取路径仍会复核内容签名。
        if (isSvg(mimeType, fileName)) {
            return isAvailableSize(accessState, size, SVG_PREVIEW_LIMIT_BYTES)
                    ? ArtifactPreviewDescriptor.svgV1() : null;
        }
        if (isVideo(mimeType, fileName)) {
            return isAvailableSize(accessState, size, VIDEO_PREVIEW_LIMIT_BYTES)
                    ? ArtifactPreviewDescriptor.videoV1() : null;
        }
        if (isAudio(mimeType, fileName)) {
            return isAvailableSize(accessState, size, AUDIO_PREVIEW_LIMIT_BYTES)
                    ? ArtifactPreviewDescriptor.audioV1() : null;
        }
        if (isJson(mimeType, fileName)) {
            return isAvailableSize(accessState, size, JSON_PREVIEW_LIMIT_BYTES)
                    ? ArtifactPreviewDescriptor.jsonV1() : null;
        }
        if (isModel3d(mimeType, fileName)) {
            return isAvailableSize(accessState, size, MODEL3D_PREVIEW_LIMIT_BYTES)
                    ? ArtifactPreviewDescriptor.model3dV1() : null;
        }
        if (isCode(mimeType, fileName)) {
            return isAvailableSize(accessState, size, CODE_PREVIEW_LIMIT_BYTES)
                    ? ArtifactPreviewDescriptor.codeV1(languageFor(fileName)) : null;
        }
        return null;
    }

    /**
     * T-20261213-165：格式已识别时返回该 kind 的预览字节上限，否则返回 null。
     *
     * <p>这是“超限导致 preview=null”与“未知格式导致 preview=null”的唯一区分依据，
     * 上限值只来自本类的 {@code *_PREVIEW_LIMIT_BYTES} 常量；调用方负责结合 access/size
     * 判断是否真的超限。判定顺序与 {@link #describe(ArtifactAccessState, String, String, Long)}
     * 保持一致，避免同一文件在两处的 kind 判定漂移。</p>
     */
    public static Long previewLimitBytes(String mimeType, String fileName) {
        if (isMarkdown(mimeType, fileName)) return PREVIEW_LIMIT_BYTES;
        if (isPptx(mimeType, fileName)) return OFFICE_PREVIEW_LIMIT_BYTES;
        if (isLegacyDoc(mimeType, fileName)) return OFFICE_PREVIEW_LIMIT_BYTES;
        if (isSvg(mimeType, fileName)) return SVG_PREVIEW_LIMIT_BYTES;
        if (isVideo(mimeType, fileName)) return VIDEO_PREVIEW_LIMIT_BYTES;
        if (isAudio(mimeType, fileName)) return AUDIO_PREVIEW_LIMIT_BYTES;
        if (isJson(mimeType, fileName)) return JSON_PREVIEW_LIMIT_BYTES;
        if (isModel3d(mimeType, fileName)) return MODEL3D_PREVIEW_LIMIT_BYTES;
        if (isCode(mimeType, fileName)) return CODE_PREVIEW_LIMIT_BYTES;
        // HTML slides 由声明 profile 决定且没有大小预算；不走普通 HTML 上限。
        if (isHtmlSlides(mimeType, fileName)) return null;
        if (isPreviewableRasterImage(mimeType)) return IMAGE_PREVIEW_LIMIT_BYTES;
        if (isPdf(mimeType, fileName)) return PDF_PREVIEW_LIMIT_BYTES;
        if (isDocx(mimeType, fileName)) return OFFICE_PREVIEW_LIMIT_BYTES;
        if (isXlsx(mimeType, fileName)) return OFFICE_PREVIEW_LIMIT_BYTES;
        if (isCsv(mimeType, fileName)) return CSV_PREVIEW_LIMIT_BYTES;
        if (isHtml(mimeType, fileName)) return HTML_PREVIEW_LIMIT_BYTES;
        if (isPlainText(mimeType)) return PREVIEW_LIMIT_BYTES;
        return null;
    }

    /**
     * 正式 Artifact 可显式声明 preview profile；未知、版本不匹配或与内容类型冲突时一律拒绝。
     * 未声明 profile 的历史 Markdown Artifact 仍按既有兼容规则处理。
     */
    public static ArtifactPreviewDescriptor describe(ArtifactAccessState accessState, String mimeType,
                                                     String fileName, Long size,
                                                     ArtifactPreviewDescriptor declared) {
        if (declared == null) {
            return describe(accessState, mimeType, fileName, size);
        }
        if (accessState != ArtifactAccessState.AVAILABLE || size == null || size < 0
                || !ArtifactPreviewDescriptor.V1.equals(declared.getSchemaVersion())) {
            return null;
        }
        if (ArtifactPreviewDescriptor.MARKDOWN_KIND.equals(declared.getKind()) && isMarkdown(mimeType, fileName)) {
            return described(declared, ArtifactPreviewDescriptor.MARKDOWN_KIND);
        }
        if (ArtifactPreviewDescriptor.HTML_KIND.equals(declared.getKind()) && isHtml(mimeType, fileName)
                && !isHtmlSlides(mimeType, fileName)) {
            return isAvailableSize(accessState, size, HTML_PREVIEW_LIMIT_BYTES)
                    ? described(declared, ArtifactPreviewDescriptor.HTML_KIND) : null;
        }
        if (ArtifactPreviewDescriptor.HTML_SLIDES_KIND.equals(declared.getKind()) && isHtmlSlides(mimeType, fileName)) {
            return described(declared, ArtifactPreviewDescriptor.HTML_SLIDES_KIND);
        }
        if (ArtifactPreviewDescriptor.IMAGE_KIND.equals(declared.getKind()) && isPreviewableRasterImage(mimeType)) {
            return isAvailableSize(accessState, size, IMAGE_PREVIEW_LIMIT_BYTES)
                    ? described(declared, ArtifactPreviewDescriptor.IMAGE_KIND) : null;
        }
        if (ArtifactPreviewDescriptor.PDF_KIND.equals(declared.getKind()) && isPdf(mimeType, fileName)) {
            return isAvailableSize(accessState, size, PDF_PREVIEW_LIMIT_BYTES)
                    ? described(declared, ArtifactPreviewDescriptor.PDF_KIND) : null;
        }
        if (ArtifactPreviewDescriptor.DOCX_KIND.equals(declared.getKind()) && isDocx(mimeType, fileName)) {
            return isAvailableSize(accessState, size, OFFICE_PREVIEW_LIMIT_BYTES)
                    ? described(declared, ArtifactPreviewDescriptor.DOCX_KIND) : null;
        }
        if (ArtifactPreviewDescriptor.PPTX_KIND.equals(declared.getKind()) && isPptx(mimeType, fileName)) {
            return isAvailableSize(accessState, size, OFFICE_PREVIEW_LIMIT_BYTES)
                    ? described(declared, ArtifactPreviewDescriptor.PPTX_KIND) : null;
        }
        if (ArtifactPreviewDescriptor.LEGACY_DOC_KIND.equals(declared.getKind()) && isLegacyDoc(mimeType, fileName)) {
            return isAvailableSize(accessState, size, OFFICE_PREVIEW_LIMIT_BYTES)
                    ? described(declared, ArtifactPreviewDescriptor.LEGACY_DOC_KIND) : null;
        }
        if (ArtifactPreviewDescriptor.SPREADSHEET_KIND.equals(declared.getKind())) {
            if (isXlsx(mimeType, fileName)) return isAvailableSize(accessState, size, OFFICE_PREVIEW_LIMIT_BYTES)
                    ? described(declared, ArtifactPreviewDescriptor.SPREADSHEET_KIND) : null;
            if (isCsv(mimeType, fileName)) return isAvailableSize(accessState, size, CSV_PREVIEW_LIMIT_BYTES)
                    ? described(declared, ArtifactPreviewDescriptor.SPREADSHEET_KIND) : null;
        }
        if (ArtifactPreviewDescriptor.TEXT_KIND.equals(declared.getKind()) && isPlainText(mimeType)) {
            return isAvailableSize(accessState, size, PREVIEW_LIMIT_BYTES)
                    ? described(declared, ArtifactPreviewDescriptor.TEXT_KIND) : null;
        }
        // 新增 kind 的声明校验：kind + MIME + 扩展名 + 预算必须同时匹配。
        if (ArtifactPreviewDescriptor.SVG_KIND.equals(declared.getKind()) && isSvg(mimeType, fileName)) {
            return isAvailableSize(accessState, size, SVG_PREVIEW_LIMIT_BYTES)
                    ? controlled(declared, ArtifactPreviewDescriptor.SVG_KIND, Map.of()) : null;
        }
        if (ArtifactPreviewDescriptor.VIDEO_KIND.equals(declared.getKind()) && isVideo(mimeType, fileName)) {
            return isAvailableSize(accessState, size, VIDEO_PREVIEW_LIMIT_BYTES)
                    ? controlled(declared, ArtifactPreviewDescriptor.VIDEO_KIND, Map.of()) : null;
        }
        if (ArtifactPreviewDescriptor.AUDIO_KIND.equals(declared.getKind()) && isAudio(mimeType, fileName)) {
            return isAvailableSize(accessState, size, AUDIO_PREVIEW_LIMIT_BYTES)
                    ? controlled(declared, ArtifactPreviewDescriptor.AUDIO_KIND, Map.of()) : null;
        }
        if (ArtifactPreviewDescriptor.JSON_KIND.equals(declared.getKind()) && isJson(mimeType, fileName)) {
            return isAvailableSize(accessState, size, JSON_PREVIEW_LIMIT_BYTES)
                    ? controlled(declared, ArtifactPreviewDescriptor.JSON_KIND, Map.of()) : null;
        }
        if (ArtifactPreviewDescriptor.MODEL3D_KIND.equals(declared.getKind()) && isModel3d(mimeType, fileName)) {
            return isAvailableSize(accessState, size, MODEL3D_PREVIEW_LIMIT_BYTES)
                    ? controlled(declared, ArtifactPreviewDescriptor.MODEL3D_KIND, Map.of()) : null;
        }
        if (ArtifactPreviewDescriptor.CODE_KIND.equals(declared.getKind()) && isCode(mimeType, fileName)) {
            return isAvailableSize(accessState, size, CODE_PREVIEW_LIMIT_BYTES)
                    ? controlled(declared, ArtifactPreviewDescriptor.CODE_KIND,
                            codeParams(declared.getParams(), fileName)) : null;
        }
        return null;
    }

    /** 只保留声明里已经通过校验的 kind 与 params，不解释、不补默认值。 */
    private static ArtifactPreviewDescriptor described(ArtifactPreviewDescriptor declared, String kind) {
        return new ArtifactPreviewDescriptor(kind, ArtifactPreviewDescriptor.V1, declared.getParams());
    }

    /** 新 kind 只透传受控 params；非 code 家族一律空对象，防止客户端借 params 注入未知键。 */
    private static ArtifactPreviewDescriptor controlled(ArtifactPreviewDescriptor declared, String kind,
                                                         Map<String, Object> params) {
        return new ArtifactPreviewDescriptor(kind, ArtifactPreviewDescriptor.V1, params);
    }

    /** 声明语言必须在固定集合内；否则按扩展名重新映射，绝不透传任意字符串。 */
    private static Map<String, Object> codeParams(Map<String, Object> declared, String fileName) {
        Object language = declared == null ? null : declared.get("language");
        String resolved = language instanceof String value && DECLARABLE_LANGUAGES.contains(value)
                ? value : languageFor(fileName);
        return resolved == null ? Map.of() : Map.of("language", resolved);
    }

    /**
     * 单一推断入口：MIME + 扩展名 + 字节签名 + 预算 → descriptor；任一不满足返回 null。
     *
     * <p>登记路径（工作区显式登记与 Python 输出持久化）都调用本方法，避免两份 else-if
     * 顺序漂移。旧 kind 的行为保持不变，新 kind 只在此处扩展。</p>
     */
    public static ArtifactPreviewDescriptor infer(String mimeType, String fileName, byte[] content) {
        if (content == null || content.length == 0) {
            return null;
        }
        long size = content.length;
        // 新增 kind 优先；.gltf 与 .json 的 MIME 有交叠，靠扩展名区分。
        if (isSvg(mimeType, fileName)) {
            return size <= SVG_PREVIEW_LIMIT_BYTES && matchesSvgSignature(content)
                    ? ArtifactPreviewDescriptor.svgV1() : null;
        }
        if (isVideo(mimeType, fileName)) {
            return size <= VIDEO_PREVIEW_LIMIT_BYTES && matchesVideoSignature(normalizedMime(mimeType), content)
                    ? ArtifactPreviewDescriptor.videoV1() : null;
        }
        if (isAudio(mimeType, fileName)) {
            return size <= AUDIO_PREVIEW_LIMIT_BYTES && matchesAudioSignature(normalizedMime(mimeType), content)
                    ? ArtifactPreviewDescriptor.audioV1() : null;
        }
        if (isModel3d(mimeType, fileName)) {
            return size <= MODEL3D_PREVIEW_LIMIT_BYTES && matchesModel3dSignature(mimeType, fileName, content)
                    ? ArtifactPreviewDescriptor.model3dV1() : null;
        }
        if (isJson(mimeType, fileName)) {
            return size <= JSON_PREVIEW_LIMIT_BYTES && isUtf8Text(content)
                    ? ArtifactPreviewDescriptor.jsonV1() : null;
        }
        if (isCode(mimeType, fileName)) {
            return size <= CODE_PREVIEW_LIMIT_BYTES && isUtf8Text(content)
                    ? ArtifactPreviewDescriptor.codeV1(languageFor(fileName)) : null;
        }
        // 旧 kind 回归：保持登记路径既有顺序与判定口径。
        if (isPreviewableRasterImage(mimeType) && matchesRasterSignature(mimeType, content)) {
            return size <= IMAGE_PREVIEW_LIMIT_BYTES ? ArtifactPreviewDescriptor.imageV1() : null;
        }
        if (isPdf(mimeType, fileName) && matchesPdfSignature(content)) {
            return size <= PDF_PREVIEW_LIMIT_BYTES ? ArtifactPreviewDescriptor.pdfV1() : null;
        }
        if (isDocx(mimeType, fileName) && matchesOfficeSignature(content)) {
            return size <= OFFICE_PREVIEW_LIMIT_BYTES ? ArtifactPreviewDescriptor.docxV1() : null;
        }
        if (isPptx(mimeType, fileName) && matchesOfficeSignature(content)) {
            return size <= OFFICE_PREVIEW_LIMIT_BYTES ? ArtifactPreviewDescriptor.pptxV1() : null;
        }
        if (isLegacyDoc(mimeType, fileName) && matchesLegacyDocSignature(content)) {
            return size <= OFFICE_PREVIEW_LIMIT_BYTES ? ArtifactPreviewDescriptor.legacyDocV1() : null;
        }
        if (isXlsx(mimeType, fileName) && matchesOfficeSignature(content)) {
            return size <= OFFICE_PREVIEW_LIMIT_BYTES ? ArtifactPreviewDescriptor.spreadsheetV1() : null;
        }
        if (isCsv(mimeType, fileName)) {
            return size <= CSV_PREVIEW_LIMIT_BYTES && isUtf8Text(content)
                    ? ArtifactPreviewDescriptor.spreadsheetV1() : null;
        }
        if ("text/markdown".equals(normalizedMime(mimeType))) {
            return size <= PREVIEW_LIMIT_BYTES && isUtf8Text(content)
                    ? ArtifactPreviewDescriptor.markdownV1() : null;
        }
        if ("text/html".equals(normalizedMime(mimeType))) {
            return size <= HTML_PREVIEW_LIMIT_BYTES && isUtf8Text(content)
                    ? ArtifactPreviewDescriptor.htmlV1() : null;
        }
        if (isPlainText(mimeType)) {
            return size <= PREVIEW_LIMIT_BYTES && isUtf8Text(content)
                    ? ArtifactPreviewDescriptor.textV1() : null;
        }
        return null;
    }

    /**
     * 文件名 → 规范 MIME；未知扩展返回 null，已知扩展但内容不合法返回 application/octet-stream。
     * 两条登记路径都用它把浏览器/宿主的不确定 MIME 收敛到同一口径。
     */
    public static String canonicalMime(String fileName, byte[] content) {
        String name = lowerName(fileName);
        if (name.endsWith(".png")) return matchesRasterSignature("image/png", content) ? "image/png" : "application/octet-stream";
        if (name.endsWith(".jpg") || name.endsWith(".jpeg")) {
            return matchesRasterSignature("image/jpeg", content) ? "image/jpeg" : "application/octet-stream";
        }
        if (name.endsWith(".gif")) return matchesRasterSignature("image/gif", content) ? "image/gif" : "application/octet-stream";
        if (name.endsWith(".webp")) return matchesRasterSignature("image/webp", content) ? "image/webp" : "application/octet-stream";
        if (name.endsWith(".bmp")) return matchesRasterSignature("image/bmp", content) ? "image/bmp" : "application/octet-stream";
        if (name.endsWith(".svg")) return matchesSvgSignature(content) ? SVG_MIME : "application/octet-stream";
        if (name.endsWith(".mp4")) return matchesMp4Signature(content) ? MP4_MIME : "application/octet-stream";
        if (name.endsWith(".webm")) return matchesWebmSignature(content) ? WEBM_MIME : "application/octet-stream";
        if (name.endsWith(".mp3")) return matchesMp3Signature(content) ? MP3_MIME : "application/octet-stream";
        if (name.endsWith(".wav")) return matchesWavSignature(content) ? WAV_MIME : "application/octet-stream";
        if (name.endsWith(".ogg")) return matchesOggSignature(content) ? OGG_MIME : "application/octet-stream";
        if (name.endsWith(".m4a")) return matchesMp4Signature(content) ? M4A_MIME : "application/octet-stream";
        if (name.endsWith(".glb")) return matchesGlbSignature(content) ? GLB_MIME : "application/octet-stream";
        if (name.endsWith(".gltf")) return matchesGltfJson(content) ? GLTF_MIME : "application/octet-stream";
        if (name.endsWith(".json")) return isUtf8Text(content) ? "application/json" : "application/octet-stream";
        if (name.endsWith(".md") || name.endsWith(".markdown")) {
            return isUtf8Text(content) ? "text/markdown" : "application/octet-stream";
        }
        if (name.endsWith(".txt")) return isUtf8Text(content) ? "text/plain" : "application/octet-stream";
        if (name.endsWith(".csv")) return isUtf8Text(content) ? "text/csv" : "application/octet-stream";
        if (name.endsWith(".html") || name.endsWith(".htm")) {
            return isUtf8Text(content) ? "text/html" : "application/octet-stream";
        }
        if (name.endsWith(".pdf")) return matchesPdfSignature(content) ? "application/pdf" : "application/octet-stream";
        if (name.endsWith(".docx")) return matchesOfficeSignature(content)
                ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                : "application/octet-stream";
        if (name.endsWith(".pptx")) return matchesOfficeSignature(content) ? PPTX_MIME : "application/octet-stream";
        if (name.endsWith(".doc")) return matchesLegacyDocSignature(content) ? LEGACY_DOC_MIME : "application/octet-stream";
        if (name.endsWith(".xlsx")) return matchesOfficeSignature(content)
                ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                : "application/octet-stream";
        if (isCodeFileName(name)) return isUtf8Text(content) ? "text/plain" : "application/octet-stream";
        return null;
    }

    public static boolean isSvg(String mimeType, String fileName) {
        return SVG_MIME.equals(normalizedMime(mimeType)) && lowerName(fileName).endsWith(".svg");
    }

    public static boolean isVideo(String mimeType, String fileName) {
        String mime = normalizedMime(mimeType);
        String name = lowerName(fileName);
        return (MP4_MIME.equals(mime) && name.endsWith(".mp4"))
                || (WEBM_MIME.equals(mime) && name.endsWith(".webm"));
    }

    public static boolean isAudio(String mimeType, String fileName) {
        String mime = normalizedMime(mimeType);
        String name = lowerName(fileName);
        return (MP3_MIME.equals(mime) && name.endsWith(".mp3"))
                || (WAV_MIME.equals(mime) && name.endsWith(".wav"))
                || (OGG_MIME.equals(mime) && name.endsWith(".ogg"))
                || (M4A_MIME.equals(mime) && name.endsWith(".m4a"));
    }

    public static boolean isJson(String mimeType, String fileName) {
        String mime = normalizedMime(mimeType);
        return ("application/json".equals(mime) || "text/json".equals(mime))
                && lowerName(fileName).endsWith(".json");
    }

    public static boolean isCode(String mimeType, String fileName) {
        String mime = normalizedMime(mimeType);
        return (mime.startsWith("text/") || "application/octet-stream".equals(mime))
                && isCodeFileName(lowerName(fileName));
    }

    public static boolean isModel3d(String mimeType, String fileName) {
        String mime = normalizedMime(mimeType);
        String name = lowerName(fileName);
        return (name.endsWith(".glb") && (GLB_MIME.equals(mime) || "application/octet-stream".equals(mime)))
                || (name.endsWith(".gltf") && (GLTF_MIME.equals(mime) || "application/json".equals(mime)));
    }

    private static boolean isCodeFileName(String lowerName) {
        for (String extension : CODE_LANGUAGES.keySet()) {
            if (lowerName.endsWith(extension)) return true;
        }
        return false;
    }

    /** 固定扩展名 → 小写语言名；未知扩展返回 null。 */
    public static String languageFor(String fileName) {
        String name = lowerName(fileName);
        for (Map.Entry<String, String> entry : CODE_LANGUAGES.entrySet()) {
            if (name.endsWith(entry.getKey())) return entry.getValue();
        }
        return null;
    }

    public static boolean matchesSvgSignature(byte[] content) {
        if (!isUtf8Text(content)) return false;
        String text = new String(content, StandardCharsets.UTF_8);
        if (text.startsWith("﻿")) text = text.substring(1);
        text = text.stripLeading();
        return (text.startsWith("<svg") || text.startsWith("<?xml")) && text.contains("<svg");
    }

    public static boolean matchesMp4Signature(byte[] content) {
        return content != null && content.length >= 8
                && content[4] == 'f' && content[5] == 't' && content[6] == 'y' && content[7] == 'p';
    }

    public static boolean matchesWebmSignature(byte[] content) {
        return startsWith(content, new byte[]{0x1A, 0x45, (byte) 0xDF, (byte) 0xA3});
    }

    public static boolean matchesMp3Signature(byte[] content) {
        if (content == null || content.length < 2) return false;
        if (startsWith(content, "ID3".getBytes(StandardCharsets.US_ASCII))) return true;
        return (content[0] & 0xFF) == 0xFF && (content[1] & 0xE0) == 0xE0;
    }

    public static boolean matchesWavSignature(byte[] content) {
        return content != null && content.length >= 12
                && startsWith(content, "RIFF".getBytes(StandardCharsets.US_ASCII))
                && content[8] == 'W' && content[9] == 'A' && content[10] == 'V' && content[11] == 'E';
    }

    public static boolean matchesOggSignature(byte[] content) {
        return startsWith(content, "OggS".getBytes(StandardCharsets.US_ASCII));
    }

    public static boolean matchesGlbSignature(byte[] content) {
        return startsWith(content, "glTF".getBytes(StandardCharsets.US_ASCII));
    }

    /** GLTF 必须是合法 UTF-8 JSON 且含 asset 对象/字段。 */
    public static boolean matchesGltfJson(byte[] content) {
        if (!isUtf8Text(content)) return false;
        try {
            String text = new String(content, StandardCharsets.UTF_8);
            if (text.startsWith("﻿")) text = text.substring(1);
            JSONObject json = JSON.parseObject(text);
            return json != null && json.get("asset") != null;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    public static boolean matchesVideoSignature(String mimeType, byte[] content) {
        String mime = normalizedMime(mimeType);
        if (WEBM_MIME.equals(mime)) return matchesWebmSignature(content);
        if (MP4_MIME.equals(mime)) return matchesMp4Signature(content);
        return false;
    }

    public static boolean matchesAudioSignature(String mimeType, byte[] content) {
        String mime = normalizedMime(mimeType);
        if (MP3_MIME.equals(mime)) return matchesMp3Signature(content);
        if (WAV_MIME.equals(mime)) return matchesWavSignature(content);
        if (OGG_MIME.equals(mime)) return matchesOggSignature(content);
        if (M4A_MIME.equals(mime)) return matchesMp4Signature(content);
        return false;
    }

    public static boolean matchesModel3dSignature(String mimeType, String fileName, byte[] content) {
        return lowerName(fileName).endsWith(".gltf") ? matchesGltfJson(content) : matchesGlbSignature(content);
    }

    /** 读取路径对新增 kind 的字节复核；旧 kind 维持既有行为。 */
    public static boolean matchesPreviewContent(ArtifactPreviewDescriptor descriptor, String mimeType,
                                                 String fileName, byte[] content) {
        if (descriptor == null) return false;
        switch (descriptor.getKind()) {
            case ArtifactPreviewDescriptor.SVG_KIND:
                return matchesSvgSignature(content);
            case ArtifactPreviewDescriptor.VIDEO_KIND:
                return matchesVideoSignature(mimeType, content);
            case ArtifactPreviewDescriptor.AUDIO_KIND:
                return matchesAudioSignature(mimeType, content);
            case ArtifactPreviewDescriptor.JSON_KIND:
            case ArtifactPreviewDescriptor.CODE_KIND:
                return isUtf8Text(content);
            case ArtifactPreviewDescriptor.MODEL3D_KIND:
                return matchesModel3dSignature(mimeType, fileName, content);
            default:
                return true;
        }
    }

    public static boolean isNewPreviewKind(String kind) {
        return ArtifactPreviewDescriptor.SVG_KIND.equals(kind)
                || ArtifactPreviewDescriptor.VIDEO_KIND.equals(kind)
                || ArtifactPreviewDescriptor.AUDIO_KIND.equals(kind)
                || ArtifactPreviewDescriptor.JSON_KIND.equals(kind)
                || ArtifactPreviewDescriptor.CODE_KIND.equals(kind)
                || ArtifactPreviewDescriptor.MODEL3D_KIND.equals(kind);
    }

    /** false 表示只需读取头部签名；true 表示需要完整内容做 UTF-8/JSON 校验。 */
    public static boolean requiresWholeContentValidation(ArtifactPreviewDescriptor descriptor, String fileName) {
        if (descriptor == null) return false;
        return ArtifactPreviewDescriptor.SVG_KIND.equals(descriptor.getKind())
                || ArtifactPreviewDescriptor.JSON_KIND.equals(descriptor.getKind())
                || ArtifactPreviewDescriptor.CODE_KIND.equals(descriptor.getKind())
                || (ArtifactPreviewDescriptor.MODEL3D_KIND.equals(descriptor.getKind())
                && lowerName(fileName).endsWith(".gltf"));
    }

    /** 校验时最多读取的字节数；二进制媒体只读头部。 */
    public static int previewValidationLimit(ArtifactPreviewDescriptor descriptor, String fileName) {
        if (descriptor == null) return 16;
        switch (descriptor.getKind()) {
            case ArtifactPreviewDescriptor.SVG_KIND:
                return (int) SVG_PREVIEW_LIMIT_BYTES;
            case ArtifactPreviewDescriptor.JSON_KIND:
                return (int) JSON_PREVIEW_LIMIT_BYTES;
            case ArtifactPreviewDescriptor.CODE_KIND:
                return (int) CODE_PREVIEW_LIMIT_BYTES;
            case ArtifactPreviewDescriptor.MODEL3D_KIND:
                return lowerName(fileName).endsWith(".gltf") ? (int) MODEL3D_PREVIEW_LIMIT_BYTES : 16;
            default:
                return 16;
        }
    }

    public static long textPreviewLimit(ArtifactPreviewDescriptor descriptor) {
        if (descriptor == null) return PREVIEW_LIMIT_BYTES;
        if (ArtifactPreviewDescriptor.HTML_KIND.equals(descriptor.getKind())) return HTML_PREVIEW_LIMIT_BYTES;
        if (ArtifactPreviewDescriptor.JSON_KIND.equals(descriptor.getKind())) return JSON_PREVIEW_LIMIT_BYTES;
        if (ArtifactPreviewDescriptor.CODE_KIND.equals(descriptor.getKind())) return CODE_PREVIEW_LIMIT_BYTES;
        return PREVIEW_LIMIT_BYTES;
    }

    /** 预览内容端点应返回的 Content-Type；新增 kind 不依赖宿主/客户端声明的 MIME。 */
    public static String previewContentType(ArtifactPreviewDescriptor descriptor, String mimeType, String fileName) {
        String name = lowerName(fileName);
        if (descriptor != null) {
            switch (descriptor.getKind()) {
                case ArtifactPreviewDescriptor.SVG_KIND:
                    return SVG_MIME;
                case ArtifactPreviewDescriptor.VIDEO_KIND:
                    return name.endsWith(".webm") || WEBM_MIME.equals(normalizedMime(mimeType))
                            ? WEBM_MIME : MP4_MIME;
                case ArtifactPreviewDescriptor.AUDIO_KIND:
                    if (name.endsWith(".wav") || WAV_MIME.equals(normalizedMime(mimeType))) return WAV_MIME;
                    if (name.endsWith(".ogg") || OGG_MIME.equals(normalizedMime(mimeType))) return OGG_MIME;
                    if (name.endsWith(".m4a") || M4A_MIME.equals(normalizedMime(mimeType))) return M4A_MIME;
                    return MP3_MIME;
                case ArtifactPreviewDescriptor.MODEL3D_KIND:
                    return name.endsWith(".gltf") ? GLTF_MIME : GLB_MIME;
                default:
                    break;
            }
        }
        String normalized = normalizedMime(mimeType);
        return normalized.isBlank() ? "application/octet-stream" : normalized;
    }

    public static boolean isPlainText(String mimeType) {
        String mime = StringUtils.defaultString(mimeType).split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        return "text/plain".equals(mime) || "text/csv".equals(mime);
    }

    public static boolean isPdf(String mimeType, String fileName) {
        String mime = StringUtils.defaultString(mimeType).split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        String name = StringUtils.defaultString(fileName).toLowerCase(Locale.ROOT);
        return "application/pdf".equals(mime) && name.endsWith(".pdf");
    }

    public static boolean isDocx(String mimeType, String fileName) {
        return "application/vnd.openxmlformats-officedocument.wordprocessingml.document".equals(normalizedMime(mimeType))
                && StringUtils.defaultString(fileName).toLowerCase(Locale.ROOT).endsWith(".docx");
    }

    /** PPTX 必须同时满足受控 MIME 与 .pptx 扩展名，避免把任意 ZIP 当演示文稿。 */
    public static boolean isPptx(String mimeType, String fileName) {
        return PPTX_MIME.equals(normalizedMime(mimeType))
                && StringUtils.defaultString(fileName).toLowerCase(Locale.ROOT).endsWith(".pptx");
    }

    /** 旧 Word 只认 application/msword + .doc；.docx 不会匹配 .doc 后缀。 */
    public static boolean isLegacyDoc(String mimeType, String fileName) {
        return LEGACY_DOC_MIME.equals(normalizedMime(mimeType))
                && StringUtils.defaultString(fileName).toLowerCase(Locale.ROOT).endsWith(".doc");
    }

    public static boolean isXlsx(String mimeType, String fileName) {
        return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet".equals(normalizedMime(mimeType))
                && StringUtils.defaultString(fileName).toLowerCase(Locale.ROOT).endsWith(".xlsx");
    }

    public static boolean isCsv(String mimeType, String fileName) {
        return "text/csv".equals(normalizedMime(mimeType))
                && StringUtils.defaultString(fileName).toLowerCase(Locale.ROOT).endsWith(".csv");
    }

    public static boolean matchesOfficeSignature(byte[] bytes) {
        return startsWith(bytes, new byte[]{'P', 'K', 3, 4});
    }

    private static String normalizedMime(String mimeType) {
        return StringUtils.defaultString(mimeType).split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
    }

    private static String lowerName(String fileName) {
        return StringUtils.defaultString(fileName).trim().toLowerCase(Locale.ROOT);
    }

    public static boolean matchesPdfSignature(byte[] bytes) {
        return startsWith(bytes, "%PDF-".getBytes(StandardCharsets.US_ASCII));
    }

    /** 旧 DOC 的 OLE2 复合文档签名；只做签名校验，不解析正文。 */
    public static boolean matchesLegacyDocSignature(byte[] bytes) {
        return startsWith(bytes, new byte[]{
                (byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0, (byte) 0xA1, (byte) 0xB1, 0x1A, (byte) 0xE1});
    }

    public static boolean isUtf8Text(byte[] content) {
        if (content == null) return false;
        for (byte value : content) if (value == 0) return false;
        try {
            StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(content));
            return true;
        } catch (CharacterCodingException ignored) {
            return false;
        }
    }

    public static boolean matchesRasterSignature(String mimeType, byte[] bytes) {
        if (bytes == null) return false;
        String mime = StringUtils.defaultString(mimeType).split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        if ("image/png".equals(mime)) return startsWith(bytes, new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10});
        if ("image/jpeg".equals(mime)) return startsWith(bytes, new byte[]{(byte) 255, (byte) 216, (byte) 255});
        if ("image/gif".equals(mime)) return startsWith(bytes, "GIF87a".getBytes(StandardCharsets.US_ASCII))
                || startsWith(bytes, "GIF89a".getBytes(StandardCharsets.US_ASCII));
        if ("image/bmp".equals(mime)) return startsWith(bytes, "BM".getBytes(StandardCharsets.US_ASCII));
        return "image/webp".equals(mime) && bytes.length >= 12
                && startsWith(bytes, "RIFF".getBytes(StandardCharsets.US_ASCII))
                && new String(bytes, 8, 4, StandardCharsets.US_ASCII).equals("WEBP");
    }

    private static boolean startsWith(byte[] bytes, byte[] prefix) {
        if (bytes.length < prefix.length) return false;
        for (int i = 0; i < prefix.length; i++) if (bytes[i] != prefix[i]) return false;
        return true;
    }

    public static boolean isMarkdown(String mimeType, String fileName) {
        String mime = StringUtils.defaultString(mimeType).trim().toLowerCase(Locale.ROOT);
        String name = StringUtils.defaultString(fileName).trim().toLowerCase(Locale.ROOT);
        return "text/markdown".equals(mime) || "text/x-markdown".equals(mime) || name.endsWith(".md");
    }

    public static boolean isHtml(String mimeType, String fileName) {
        String mime = StringUtils.defaultString(mimeType).trim().toLowerCase(Locale.ROOT);
        String name = StringUtils.defaultString(fileName).trim().toLowerCase(Locale.ROOT);
        return "text/html".equals(mime) || "application/xhtml+xml".equals(mime)
                || name.endsWith(".html") || name.endsWith(".htm");
    }

    /** Slides 由 Report Python 协议以受控 MIME 声明，不能只根据文件名猜测。 */
    public static boolean isHtmlSlides(String mimeType, String fileName) {
        String mime = StringUtils.defaultString(mimeType).trim().toLowerCase(Locale.ROOT);
        return "text/html+slides".equals(mime) || "application/vnd.flocier.html-slides".equals(mime);
    }

    /** SVG 不走本阶段预览：它可携带脚本/外部引用，当前仅允许受控下载。 */
    public static boolean isPreviewableRasterImage(String mimeType) {
        String mime = StringUtils.defaultString(mimeType).split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        return "image/png".equals(mime) || "image/jpeg".equals(mime) || "image/webp".equals(mime)
                || "image/gif".equals(mime) || "image/bmp".equals(mime);
    }

    public static boolean isBinaryPreview(ArtifactPreviewDescriptor descriptor) {
        return descriptor != null && (ArtifactPreviewDescriptor.IMAGE_KIND.equals(descriptor.getKind())
                || ArtifactPreviewDescriptor.PDF_KIND.equals(descriptor.getKind())
                || ArtifactPreviewDescriptor.DOCX_KIND.equals(descriptor.getKind())
                || ArtifactPreviewDescriptor.PPTX_KIND.equals(descriptor.getKind())
                || ArtifactPreviewDescriptor.LEGACY_DOC_KIND.equals(descriptor.getKind())
                || ArtifactPreviewDescriptor.SPREADSHEET_KIND.equals(descriptor.getKind())
                || ArtifactPreviewDescriptor.SVG_KIND.equals(descriptor.getKind())
                || ArtifactPreviewDescriptor.VIDEO_KIND.equals(descriptor.getKind())
                || ArtifactPreviewDescriptor.AUDIO_KIND.equals(descriptor.getKind())
                || ArtifactPreviewDescriptor.MODEL3D_KIND.equals(descriptor.getKind()))
                && ArtifactPreviewDescriptor.V1.equals(descriptor.getSchemaVersion());
    }

    private static boolean isAvailableSize(ArtifactAccessState accessState, Long size, long limitBytes) {
        return accessState == ArtifactAccessState.AVAILABLE && size != null && size >= 0 && size <= limitBytes;
    }
}
