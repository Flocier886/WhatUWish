package com.flocier.test.artifact;

import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.session.Configuration;
import org.junit.Test;

import java.io.InputStream;
import java.util.List;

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
        parameters.put("limit", 21);
        parameters.put("lifecycleEnabled", false);
        String sql = configuration.getMappedStatement(artifactLibrary).getBoundSql(parameters).getSql();
        assertTrue(sql, sql.contains("run_ledger"));
        assertTrue(sql, sql.contains("conversation_file_session"));
        assertTrue(sql, sql.contains("ESCAPE '!'"));
        assertTrue(sql, sql.contains("ORDER BY a.create_time DESC, a.artifact_id DESC"));
    }
}
