package com.flocier.test.auth;

import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.file.ConversationFileSession;
import com.flocier.infrastructure.adapter.repository.mysql.ConversationFileAdapter;
import com.flocier.infrastructure.dao.IConversationFileDao;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.annotation.MapperScan;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.jdbc.DataSourceBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;

import javax.sql.DataSource;
import java.time.Instant;
import java.util.UUID;

/** 真实 MySQL 验证文件会话的归属写入与读取，历史空归属保持为空。 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(classes = ConversationFileOwnershipMysqlTest.MysqlTestConfiguration.class,
        webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("dev")
public class ConversationFileOwnershipMysqlTest {

    private static final String PREFIX = "it-file-session-";

    @Autowired
    private ConversationFileRepository conversationFileRepository;

    @Autowired
    private DataSource dataSource;

    @Autowired
    private Environment environment;

    private boolean temporarySchemaVerified;

    /** 自定义 DataSource 直接读取该配置；同时校验实际连接 URL，防止配置被覆盖后误写共享 schema。 */
    @Before
    public void requireTemporarySchema() {
        String configuredUrl = environment.getRequiredProperty("spring.datasource.mysql.url");
        TestSchemaGuard.assertTemporarySchema(configuredUrl);
        try (java.sql.Connection connection = dataSource.getConnection()) {
            String actualUrl = connection.getMetaData().getURL();
            TestSchemaGuard.assertTemporarySchema(actualUrl);
            Assert.assertEquals("自定义 DataSource 实际连接库必须与配置一致",
                    TestSchemaGuard.extractDatabaseName(configuredUrl),
                    TestSchemaGuard.extractDatabaseName(actualUrl));
        } catch (java.sql.SQLException e) {
            throw new IllegalStateException("无法校验测试数据源 URL: " + e.getClass().getSimpleName());
        }
        temporarySchemaVerified = true;
    }

    @After
    public void cleanup() {
        // @Before 失败时 JUnit 仍会执行 @After；未通过守卫时不得清理，避免误删共享 schema。
        if (!temporarySchemaVerified) {
            return;
        }
        new JdbcTemplate(dataSource).update(
                "DELETE FROM conversation_file_session WHERE session_id LIKE ?", PREFIX + "%");
    }

    @Test
    public void shouldPersistOwnerAndKeepLegacySessionUnassigned() {
        Instant now = Instant.now();
        String ownedSession = PREFIX + UUID.randomUUID();
        String legacySession = PREFIX + UUID.randomUUID();

        conversationFileRepository.createSession(new ConversationFileSession(
                ownedSession, "0".repeat(64), now, now.plusSeconds(3600), "user-a"));
        conversationFileRepository.createSession(new ConversationFileSession(
                legacySession, "0".repeat(64), now, now.plusSeconds(3600)));

        Assert.assertEquals("user-a",
                conversationFileRepository.findSession(ownedSession).orElseThrow().userId());
        Assert.assertNull(conversationFileRepository.findSession(legacySession).orElseThrow().userId());
    }

    @Configuration
    @MapperScan(basePackages = "com.flocier.infrastructure.dao", sqlSessionFactoryRef = "fileOwnershipSqlSessionFactory")
    static class MysqlTestConfiguration {

        @Bean
        DataSource fileOwnershipDataSource(Environment environment) {
            return DataSourceBuilder.create()
                    .driverClassName(environment.getRequiredProperty("spring.datasource.mysql.driver-class-name"))
                    .url(environment.getRequiredProperty("spring.datasource.mysql.url"))
                    .username(environment.getRequiredProperty("spring.datasource.mysql.username"))
                    .password(environment.getRequiredProperty("spring.datasource.mysql.password"))
                    .build();
        }

        @Bean
        SqlSessionFactory fileOwnershipSqlSessionFactory(DataSource fileOwnershipDataSource) throws Exception {
            SqlSessionFactoryBean factoryBean = new SqlSessionFactoryBean();
            factoryBean.setDataSource(fileOwnershipDataSource);
            factoryBean.setMapperLocations(new PathMatchingResourcePatternResolver()
                    .getResources("classpath:mybatis/mapper/*_mapper.xml"));
            return factoryBean.getObject();
        }

        @Bean
        ConversationFileRepository conversationFileRepository(IConversationFileDao dao) {
            return new ConversationFileAdapter(dao);
        }
    }
}
