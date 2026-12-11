package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.llm.LlmChatModelFactory;
import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmModelResolver;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.YamlLlmModelResolver;
import com.flocier.infrastructure.adapter.port.SpringAiLlmChatModelFactory;
import org.junit.Test;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.Assert.assertSame;

/**
 * T-20261211-121：真实 Spring 装配门禁。
 *
 * <p>只注册 resolver 与 factory 两个 bean，不扫描全量上下文、不连 DB。
 * 用于证明构造器注入后 `LlmModelResolver` / `LlmChatModelFactory` 能同时创建，
 * 且缓存路径在装配后仍复用同一实例（模型构造不触发真实 HTTP）。</p>
 */
public class LlmRuntimeAssemblyTest {

    private final ApplicationContextRunner contextRunner = new ApplicationContextRunner()
            .withUserConfiguration(YamlLlmModelResolver.class, SpringAiLlmChatModelFactory.class);

    @Test
    public void shouldCreateResolverAndFactoryBeans() {
        contextRunner.run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).hasSingleBean(LlmChatModelFactory.class);
            assertThat(context).hasSingleBean(LlmModelResolver.class);
            assertThat(context.getBean(LlmModelResolver.class)).isInstanceOf(YamlLlmModelResolver.class);
        });
    }

    @Test
    public void shouldReuseCachedChatModelForSameAlias() {
        contextRunner.run(context -> {
            LlmModelResolver resolver = context.getBean(LlmModelResolver.class);
            LlmResolvedModel resolvedModel = LlmResolvedModel.builder()
                    .alias("default-chat")
                    .config(LlmModelConfig.builder()
                            .provider("local")
                            .model("gpt-4o-mini")
                            .baseUrl("https://api.example.com")
                            .apiKey("test-key")
                            .interfacePath("/v1/chat/completions")
                            .build())
                    .build();

            OpenAiChatModel first = resolver.resolve(resolvedModel);
            OpenAiChatModel second = resolver.resolve(resolvedModel);

            assertSame(first, second);
        });
    }
}
