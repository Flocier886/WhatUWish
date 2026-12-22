package com.flocier.test.artifact;

import com.flocier.infrastructure.dao.IArtifactLedgerDao;
import org.apache.ibatis.annotations.ResultMap;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.session.Configuration;
import org.junit.Test;

import java.io.InputStream;
import java.lang.reflect.Method;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * 解析真实 MyBatis Mapper XML，验证新增语句、resultMap、include 与 DAO 绑定可加载。
 *
 * <p>不连接数据库、不执行 SQL；只证明 mapper 资源在 MySQL 适配器启动时能完成解析。</p>
 */
public class ArtifactLibraryMapperXmlTest {

    @Test
    public void libraryStatementsParseAndBindToDaoMethods() throws Exception {
        Configuration configuration = new Configuration();
        for (String resource : List.of("mybatis/mapper/artifact_ledger_mapper.xml",
                "mybatis/mapper/conversation_file_mapper.xml")) {
            try (InputStream input = getClass().getClassLoader().getResourceAsStream(resource)) {
                assertNotNull("missing mapper resource " + resource, input);
                new XMLMapperBuilder(input, configuration, resource, configuration.getSqlFragments()).parse();
            }
        }

        String artifactLibrary = "com.flocier.infrastructure.dao.IArtifactLedgerDao.queryLibrary";
        String artifactDelete = "com.flocier.infrastructure.dao.IArtifactLedgerDao.softDelete";
        String fileLibrary = "com.flocier.infrastructure.dao.IConversationFileDao.queryLibrary";
        String fileUsage = "com.flocier.infrastructure.dao.IConversationFileDao.queryUsage";
        assertNotNull(configuration.getMappedStatement(artifactLibrary));
        assertNotNull(configuration.getMappedStatement(artifactDelete));
        assertNotNull(configuration.getMappedStatement(fileLibrary));
        assertNotNull(configuration.getMappedStatement(fileUsage));

        java.util.Map<String, Object> parameters = new java.util.HashMap<>();
        parameters.put("userId", "user-a");
        parameters.put("admin", false);
        parameters.put("artifactType", "report");
        parameters.put("sessionId", "s-a");
        parameters.put("keyword", "报告");
        parameters.put("createdAfter", java.time.LocalDateTime.of(2026, 12, 1, 0, 0));
        parameters.put("limit", 21);
        parameters.put("lifecycleEnabled", false);
        String sql = configuration.getMappedStatement(artifactLibrary).getBoundSql(parameters).getSql();
        assertTrue(sql, sql.contains("run_ledger"));
        assertTrue(sql, sql.contains("conversation_file_session"));
        assertTrue(sql, sql.contains("ESCAPE '!'"));
        assertTrue(sql, sql.contains("a.create_time >= ?"));
        assertTrue(sql, sql.contains("ORDER BY a.create_time DESC, a.artifact_id DESC"));

        assertNotNull("cleanup 查询复用既有 resultMap",
                configuration.getResultMap("com.flocier.infrastructure.dao.IArtifactLedgerDao.ArtifactLedgerMap"));
        Method candidates = IArtifactLedgerDao.class.getMethod("queryContentCleanupCandidates", int.class);
        Select select = candidates.getAnnotation(Select.class);
        assertNotNull(select);
        String selectSql = String.join(" ", select.value());
        assertTrue(selectSql, selectSql.contains("deleted = 1"));
        assertTrue(selectSql, selectSql.contains("local_artifact_storage"));
        assertTrue(selectSql, selectSql.contains("contentCleanedAt"));
        assertTrue(selectSql, selectSql.contains("contentCleanupRetainedSharedAt"));
        ResultMap resultMap = candidates.getAnnotation(ResultMap.class);
        assertNotNull(resultMap);
        assertEquals("ArtifactLedgerMap", resultMap.value()[0]);

        Method count = IArtifactLedgerDao.class.getMethod("countActiveContentReference",
                String.class, String.class, String.class);
        Select countSelect = count.getAnnotation(Select.class);
        assertNotNull(countSelect);
        assertTrue(String.join(" ", countSelect.value()).contains("deleted IS NULL OR deleted = 0"));

        Method cleaned = IArtifactLedgerDao.class.getMethod("markContentCleaned", String.class, String.class);
        Update cleanedUpdate = cleaned.getAnnotation(Update.class);
        assertNotNull(cleanedUpdate);
        assertTrue(String.join(" ", cleanedUpdate.value()).contains("contentCleanedAt"));
        Method retained = IArtifactLedgerDao.class.getMethod(
                "markContentCleanupRetainedShared", String.class, String.class);
        Update retainedUpdate = retained.getAnnotation(Update.class);
        assertNotNull(retainedUpdate);
        assertTrue(String.join(" ", retainedUpdate.value()).contains("contentCleanupRetainedSharedAt"));

        // 注解 SQL 与 XML 共存时能在同一 Configuration 绑定；不连接数据库，不执行 SQL。
        String cleanupStatement = "com.flocier.infrastructure.dao.IArtifactLedgerDao.queryContentCleanupCandidates";
        assertNotNull(configuration.getMappedStatement(cleanupStatement));
        java.util.Map<String, Object> cleanupParams = new java.util.HashMap<>();
        cleanupParams.put("limit", 100);
        String cleanupSql = configuration.getMappedStatement(cleanupStatement)
                .getBoundSql(cleanupParams).getSql();
        assertTrue(cleanupSql, cleanupSql.contains("storage_key IS NOT NULL"));
        assertTrue(cleanupSql, cleanupSql.contains("local_artifact_storage"));
        assertNotNull(configuration.getMappedStatement(
                "com.flocier.infrastructure.dao.IArtifactLedgerDao.markContentCleaned"));
    }
}
