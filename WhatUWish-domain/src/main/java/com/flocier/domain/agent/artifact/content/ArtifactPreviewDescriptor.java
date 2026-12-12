package com.flocier.domain.agent.artifact.content;

import lombok.EqualsAndHashCode;
import lombok.Getter;
import lombok.ToString;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/** 描述文件服务返回的受控预览内容形态，不绑定具体前端组件。 */
@Getter
@EqualsAndHashCode
@ToString
public final class ArtifactPreviewDescriptor {
    public static final String MARKDOWN_KIND = "markdown";
    public static final String HTML_KIND = "html";
    public static final String HTML_SLIDES_KIND = "html-slides";
    public static final String IMAGE_KIND = "image";
    public static final String PDF_KIND = "pdf";
    public static final String DOCX_KIND = "docx";
    /** Office Open XML 演示文稿；前端 renderer 由后续任务接入。 */
    public static final String PPTX_KIND = "pptx";
    /** 旧二进制 Word（.doc）；与 .docx 严格区分。 */
    public static final String LEGACY_DOC_KIND = "legacy-doc";
    public static final String SPREADSHEET_KIND = "spreadsheet";
    public static final String TEXT_KIND = "text";
    /** 矢量图；只以 {@code <img>} 方式渲染，内容端点不得返回 text/html。 */
    public static final String SVG_KIND = "svg";
    public static final String VIDEO_KIND = "video";
    public static final String AUDIO_KIND = "audio";
    public static final String JSON_KIND = "json";
    /** 源码文本；params.language 只来自 policy 内的固定扩展名映射。 */
    public static final String CODE_KIND = "code";
    /** glTF/GLB 三维模型；前端复用 GenUiModel3D。 */
    public static final String MODEL3D_KIND = "model3d";
    public static final String V1 = "v1";

    private final String kind;
    private final String schemaVersion;
    /**
     * 可选、可扩展的预览参数，只原样透传声明值。
     * 未知键保留但不解释；缺省为空 Map，序列化为 {@code {}}。
     */
    private final Map<String, Object> params;

    public ArtifactPreviewDescriptor(String kind, String schemaVersion) {
        this(kind, schemaVersion, Map.of());
    }

    /**
     * 参数来自 JSON 对象，可能包含 null 值，因此不能使用会拒绝 null 的 {@link Map#copyOf}；
     * 对外仍保持不可变，避免调用方修改已发布的事件载荷。
     */
    public ArtifactPreviewDescriptor(String kind, String schemaVersion, Map<String, Object> params) {
        this.kind = kind;
        this.schemaVersion = schemaVersion;
        this.params = params == null || params.isEmpty()
                ? Map.of()
                : Collections.unmodifiableMap(new LinkedHashMap<>(params));
    }

    public static ArtifactPreviewDescriptor markdownV1() {
        return new ArtifactPreviewDescriptor(MARKDOWN_KIND, V1);
    }

    public static ArtifactPreviewDescriptor htmlV1() {
        return new ArtifactPreviewDescriptor(HTML_KIND, V1);
    }

    public static ArtifactPreviewDescriptor htmlSlidesV1() {
        return new ArtifactPreviewDescriptor(HTML_SLIDES_KIND, V1);
    }

    public static ArtifactPreviewDescriptor imageV1() {
        return new ArtifactPreviewDescriptor(IMAGE_KIND, V1);
    }

    public static ArtifactPreviewDescriptor pdfV1() {
        return new ArtifactPreviewDescriptor(PDF_KIND, V1);
    }

    public static ArtifactPreviewDescriptor docxV1() {
        return new ArtifactPreviewDescriptor(DOCX_KIND, V1);
    }

    public static ArtifactPreviewDescriptor pptxV1() {
        return new ArtifactPreviewDescriptor(PPTX_KIND, V1);
    }

    public static ArtifactPreviewDescriptor legacyDocV1() {
        return new ArtifactPreviewDescriptor(LEGACY_DOC_KIND, V1);
    }

    public static ArtifactPreviewDescriptor spreadsheetV1() {
        return new ArtifactPreviewDescriptor(SPREADSHEET_KIND, V1);
    }

    public static ArtifactPreviewDescriptor textV1() {
        return new ArtifactPreviewDescriptor(TEXT_KIND, V1);
    }

    public static ArtifactPreviewDescriptor svgV1() {
        return new ArtifactPreviewDescriptor(SVG_KIND, V1);
    }

    public static ArtifactPreviewDescriptor videoV1() {
        return new ArtifactPreviewDescriptor(VIDEO_KIND, V1);
    }

    public static ArtifactPreviewDescriptor audioV1() {
        return new ArtifactPreviewDescriptor(AUDIO_KIND, V1);
    }

    public static ArtifactPreviewDescriptor jsonV1() {
        return new ArtifactPreviewDescriptor(JSON_KIND, V1);
    }

    /** 语言只接受 policy 固定映射产生的小写值。 */
    public static ArtifactPreviewDescriptor codeV1(String language) {
        return new ArtifactPreviewDescriptor(CODE_KIND, V1,
                language == null || language.isBlank() ? Map.of() : Map.of("language", language));
    }

    public static ArtifactPreviewDescriptor model3dV1() {
        return new ArtifactPreviewDescriptor(MODEL3D_KIND, V1);
    }
}
