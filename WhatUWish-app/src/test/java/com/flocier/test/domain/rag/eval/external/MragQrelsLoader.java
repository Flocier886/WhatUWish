package com.flocier.test.domain.rag.eval.external;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * 读取 MRAG 的 queries.jsonl / qrels.jsonl。
 *
 * <p>只解析数据格式，不复制 master 的 Python 实现；校验放在本地，确保外部资产
 * 不能把坏数据静默带进评测。</p>
 */
public final class MragQrelsLoader {

    private final ObjectMapper mapper;

    public MragQrelsLoader() {
        this(new ObjectMapper().configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false));
    }

    public MragQrelsLoader(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public MragQrelsDataset load(Path queriesFile, Path qrelsFile) throws IOException {
        List<MragQuery> queries = loadJsonl(queriesFile, MragQuery.class);
        List<MragQrel> qrels = loadJsonl(qrelsFile, MragQrel.class);
        validate(queries, qrels, queriesFile, qrelsFile);
        return new MragQrelsDataset(queries, qrels);
    }

    private <T> List<T> loadJsonl(Path file, Class<T> type) throws IOException {
        if (!Files.exists(file)) {
            throw new IOException("MRAG 数据文件不存在: " + file);
        }
        List<T> records = new ArrayList<>();
        for (String line : Files.readAllLines(file, StandardCharsets.UTF_8)) {
            String raw = line.trim();
            if (raw.isEmpty()) {
                continue;
            }
            records.add(mapper.readValue(raw, type));
        }
        return records;
    }

    private void validate(List<MragQuery> queries, List<MragQrel> qrels, Path queriesFile, Path qrelsFile) {
        if (queries.isEmpty()) {
            throw new IllegalArgumentException("MRAG queries 不能为空: " + queriesFile);
        }
        Set<String> queryIds = new HashSet<>();
        for (MragQuery query : queries) {
            if (isBlank(query.queryId())) {
                throw new IllegalArgumentException("MRAG query_id 不能为空: " + queriesFile);
            }
            if (isBlank(query.question())) {
                throw new IllegalArgumentException("MRAG question 不能为空: " + query.queryId());
            }
            if (!queryIds.add(query.queryId())) {
                throw new IllegalArgumentException("MRAG query_id 重复: " + query.queryId());
            }
        }
        if (qrels.isEmpty()) {
            throw new IllegalArgumentException("MRAG qrels 不能为空: " + qrelsFile);
        }
        for (MragQrel qrel : qrels) {
            if (isBlank(qrel.queryId()) || isBlank(qrel.canonicalKey())) {
                throw new IllegalArgumentException("MRAG qrel 的 query_id/canonical_key 不能为空: " + qrelsFile);
            }
            if (!queryIds.contains(qrel.queryId())) {
                throw new IllegalArgumentException("MRAG qrel 引用了不存在的 query_id: " + qrel.queryId());
            }
            if (qrel.grade() < 0) {
                throw new IllegalArgumentException("MRAG qrel grade 不能为负数: " + qrel.queryId());
            }
        }
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
