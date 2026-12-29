package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeBinding;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeDescriptor;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeFormatter;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeSource;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import org.junit.Assert;
import org.junit.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * T-10a：默认 ReAct system 与 master USER_FACING_REPLY_CONTRACT 对齐后的快照契约。
 *
 * <p>只锁定提示词文本与交付说明文案，不覆盖工具执行、observation 或产物登记逻辑。</p>
 */
public class T10aPromptContractSnapshotTest {

    private static final String CONTRACT_MARKER = "USER_FACING_REPLY_CONTRACT_V7";

    private final String prompt = new ReactorConfig().resolveReactSystemPrompt();

    @Test
    public void defaultPromptCarriesMasterUserFacingReplyContract() {
        Assert.assertEquals("终答合同只能出现一次",
                1, occurrences(prompt, CONTRACT_MARKER));
        Assert.assertTrue(prompt.contains("# 面向用户的终答约定 (" + CONTRACT_MARKER + ")"));
        Assert.assertTrue(prompt.contains("## 终答定义"));
        Assert.assertTrue(prompt.contains("最小有用回复"));
        Assert.assertTrue(prompt.contains("合法 GFM"));
        Assert.assertTrue(prompt.contains("**禁止**把 tool observation"));
        Assert.assertTrue(prompt.contains("工作区相对路径或唯一文件名"));
        Assert.assertTrue(prompt.contains("前端只认这段 $$$ 列表做重点文件展示"));
        Assert.assertTrue(prompt.contains("# 语言"));
    }

    @Test
    public void deliveryContractUsesWorkspacePathInsteadOfArtifactKey() {
        Assert.assertFalse("$$$ 交付不得再要求 artifactKey", prompt.contains("artifactKey"));
        int markerIndex = prompt.indexOf("## 交付文件标记（必须）");
        Assert.assertTrue(markerIndex > 0);
        String delivery = prompt.substring(markerIndex);
        Assert.assertTrue(delivery.contains("$$$"));
        Assert.assertTrue(delivery.contains("工作区相对路径"));
        Assert.assertTrue(delivery.contains("唯一文件名"));
    }

    @Test
    public void selfInventedPerToolSentenceIsRemoved() {
        Assert.assertFalse("自研的“每次调用工具前”句子不得默认保留",
                prompt.contains("每次调用工具前"));
        // master 的规划语义仍保留。
        Assert.assertTrue(prompt.contains("Think, then act"));
    }

    @Test
    public void intermediateTurnNarrationIsDefaultActionIntentAndFinalContractIsUnchanged() {
        Assert.assertTrue(prompt.contains("## 中间轮动作意图（默认）"));
        Assert.assertTrue(prompt.contains("每轮 think→act 准备调用工具前"));
        Assert.assertTrue(prompt.contains("默认先用一句简短中文（建议 ≤30 字）"));
        Assert.assertTrue(prompt.contains("说明本轮要做什么 / 为什么"));
        Assert.assertTrue(prompt.contains("这不是硬性逐字要求"));
        Assert.assertTrue(prompt.contains("紧接上一步的机械重试或无新意图时可以省略"));
        Assert.assertTrue(prompt.contains("不要连续多轮完全不说明"));
        Assert.assertTrue(prompt.contains("不重复套话"));
        Assert.assertTrue(prompt.contains("不暴露隐藏推理/思维链（CoT）"));
        Assert.assertTrue(prompt.contains("不要把 tool observation 粘贴进过程句"));
        Assert.assertTrue(prompt.contains("中间轮不写完整结论"));
        Assert.assertFalse("中间叙述不得再保持“若需要/可选”",
                prompt.contains("若需要边做边说"));
        Assert.assertFalse("旧 V6 可选措辞不得残留",
                prompt.contains("中间轮若需要边做边说"));
        Assert.assertFalse("不得退回只列三个触发点的旧 V7 草稿",
                prompt.contains("不要求每个工具轮都写"));
        // 无工具最后一轮的终答与交付标记规则保持不变。
        Assert.assertTrue(prompt.contains("## 终答定义"));
        Assert.assertTrue(prompt.contains("先结论/答案"));
        Assert.assertTrue(prompt.contains("$$$"));
        Assert.assertTrue(prompt.contains("## 交付文件标记（必须）"));
    }

    @Test
    public void systemPromptContainsNoToolCatalogOrParams() {
        Assert.assertFalse(prompt.contains("{{tool_list}}"));
        Assert.assertFalse(prompt.contains("{{tools}}"));
        Assert.assertFalse(prompt.contains("tool_list"));
        Assert.assertFalse("system 不得内联工具参数 schema", prompt.contains("params:"));
        Assert.assertFalse("system 不得内联工具目录条目", prompt.contains("- name:"));
        // tools[] 唯一目录的本地适配仍在。
        Assert.assertTrue(prompt.contains("只用当前会话提供给你的工具"));
    }

    @Test
    public void necessaryLocalAdaptationsRemain() {
        Assert.assertTrue(prompt.contains("若本轮提供 memory 工具"));
        Assert.assertTrue(prompt.contains("skills/<name>/"));
        Assert.assertTrue(prompt.contains("workspace_read"));
        Assert.assertTrue(prompt.contains("workspace_glob"));
        Assert.assertTrue(prompt.contains("code_execution"));
    }

    @Test
    public void customPromptGetsUserFacingContractExactlyOnce() {
        ReactorConfig config = new ReactorConfig();
        config.setReactSystemPromptMap("{\"default\":\"自定义系统提示，不含默认合同。\"}");

        String custom = config.resolveReactSystemPrompt();

        Assert.assertTrue(custom.startsWith("自定义系统提示"));
        Assert.assertEquals(1, occurrences(custom, CONTRACT_MARKER));
        Assert.assertTrue(custom.contains("## 交付文件标记（必须）"));
        Assert.assertEquals("重复 resolve 不得叠加合同", custom, config.resolveReactSystemPrompt());
    }

    @Test
    public void workingTreePromptMatchesClasspathSnapshot() throws IOException {
        String expected;
        try (InputStream input = getClass().getResourceAsStream("/t10a/prompt-snapshot.txt")) {
            Assert.assertNotNull("classpath snapshot missing: /t10a/prompt-snapshot.txt", input);
            expected = new String(input.readAllBytes(), StandardCharsets.UTF_8);
        }
        Assert.assertEquals(expected.replace("\r\n", "\n"), prompt.replace("\r\n", "\n"));
    }

    @Test
    public void artifactSummaryContextUsesWorkspaceDeliveryWording() {
        ArtifactRuntimeDescriptor descriptor = ArtifactRuntimeDescriptor.builder()
                .artifactId("artifact-1")
                .name("chart.png")
                .artifactType("image")
                .artifactRole("output")
                .visibility("visible")
                .fileName("chart.png")
                .contentSummary("图表")
                .build();
        ArtifactRuntimeSource source = ArtifactRuntimeSource.builder()
                .toolCallId("call-1")
                .toolName("chart_generator")
                .build();

        String context = new ArtifactRuntimeFormatter().formatSummaryContext(
                List.of(ArtifactRuntimeBinding.builder().source(source).descriptor(descriptor).build()));
        String instruction = context.substring(context.lastIndexOf('\n') + 1);

        Assert.assertTrue(instruction.contains("$$$"));
        Assert.assertTrue(instruction.contains("工作区相对路径或唯一文件名"));
        Assert.assertFalse("交付说明不得再要求 artifactKey", instruction.contains("artifactKey"));
    }

    private static int occurrences(String text, String marker) {
        int count = 0;
        int index = 0;
        while ((index = text.indexOf(marker, index)) >= 0) {
            count++;
            index += marker.length();
        }
        return count;
    }

}
