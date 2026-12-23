-- 与 Spring AI 1.1.0 PgVectorStore 默认 schema 保持一致（id/ content/ metadata json/ embedding vector(1536)）。
-- 维度必须与 .env 的 AI_AGENT_EMBEDDING_DIMENSIONS 一致；更换 embedding 模型维度时同步修改此处。
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS vector_store (
    id uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
    content text,
    metadata json,
    embedding vector(1536)
);

CREATE INDEX IF NOT EXISTS spring_ai_vector_index
    ON vector_store USING hnsw (embedding vector_cosine_ops);
