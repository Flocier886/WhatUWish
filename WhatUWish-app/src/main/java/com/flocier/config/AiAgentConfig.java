package com.flocier.config;

import lombok.extern.slf4j.Slf4j;
import org.springframework.ai.document.MetadataMode;
import org.springframework.ai.openai.OpenAiEmbeddingModel;
import org.springframework.ai.openai.OpenAiEmbeddingOptions;
import org.springframework.ai.openai.api.OpenAiApi;
import org.springframework.ai.transformer.splitter.TokenTextSplitter;
import org.springframework.ai.vectorstore.pgvector.PgVectorStore;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;

@Slf4j
@Configuration
public class AiAgentConfig {

    /**
     * RAG 向量库与主链路聊天模型解耦：
     * embedding 默认沿用当前 chat 的来源，但可以在 yml 中单独切换到另一套 provider。
     */
    @Bean("vectorStore")
    public PgVectorStore pgVectorStore(@Value("${reactor.embedding.base-url:${spring.ai.openai.base-url}}") String embeddingBaseUrl,
                                       @Value("${reactor.embedding.api-key:${spring.ai.openai.api-key}}") String embeddingApiKey,
                                       @Value("${reactor.embedding.model:text-embedding-3-small}") String embeddingModelName,
                                       @Value("${reactor.embedding.dimensions:1536}") Integer embeddingDimensions,
                                       @Value("${reactor.embedding.vector-table-name:${spring.ai.vectorstore.pgvector.table-name:vector_store_test}}") String vectorTableName,
                                       @Qualifier("pgVectorJdbcTemplate") JdbcTemplate jdbcTemplate) {

        log.info("RAG embedding configured: model={}, dimensions={}, table={}, baseUrl={}",
                embeddingModelName, embeddingDimensions, vectorTableName, embeddingBaseUrl);

        OpenAiApi openAiApi = OpenAiApi.builder()
                .baseUrl(embeddingBaseUrl)
                .apiKey(embeddingApiKey)
                .build();

        OpenAiEmbeddingModel embeddingModel = new OpenAiEmbeddingModel(
                openAiApi, MetadataMode.EMBED, buildEmbeddingOptions(embeddingModelName, embeddingDimensions));
        return PgVectorStore.builder(jdbcTemplate, embeddingModel)
                .vectorTableName(vectorTableName)
                .build();
    }

    static OpenAiEmbeddingOptions buildEmbeddingOptions(String model, Integer dimensions) {
        OpenAiEmbeddingOptions.Builder options = OpenAiEmbeddingOptions.builder()
                .model(model);
        if (dimensions != null && dimensions > 0) {
            options.dimensions(dimensions);
        }
        return options.build();
    }

    @Bean
    public TokenTextSplitter tokenTextSplitter() {
        return new TokenTextSplitter(2000,50,50,0,true);
    }
}
