package com.flocier.test.auth;

import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRecord;
import com.flocier.infrastructure.adapter.repository.mysql.DesktopControlAdapter;
import com.flocier.infrastructure.dao.IAiAgentBrowserSessionDao;
import com.flocier.infrastructure.dao.IDesktopControlDao;
import com.flocier.infrastructure.dao.po.AiAgentBrowserSession;
import com.flocier.infrastructure.dao.po.DesktopControlPO;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.auth.UserRole;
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
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

/** 真实 MySQL 验证桌面接管与浏览器会话的用户归属读写。 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(classes = DesktopAndBrowserOwnershipMysqlTest.MysqlTestConfiguration.class,
        webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("dev")
public class DesktopAndBrowserOwnershipMysqlTest {

    private static final String PREFIX = "it-own-";

    @Autowired
    private IDesktopControlDao desktopControlDao;

    @Autowired
    private IAiAgentBrowserSessionDao browserSessionDao;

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
        JdbcTemplate jdbcTemplate = new JdbcTemplate(dataSource);
        jdbcTemplate.update("DELETE FROM ai_agent_desktop_control WHERE control_id LIKE ?", PREFIX + "%");
        jdbcTemplate.update("DELETE FROM ai_agent_kernel_browser_session WHERE owner_key LIKE ?", PREFIX + "%");
    }

    @Test
    public void shouldScopeDesktopControlsByUser() {
        String sessionId = PREFIX + UUID.randomUUID();
        desktopControlDao.insert(desktop(PREFIX + UUID.randomUUID(), sessionId, "user-a"));
        desktopControlDao.insert(desktop(PREFIX + UUID.randomUUID(), sessionId, "user-b"));
        desktopControlDao.insert(desktop(PREFIX + UUID.randomUUID(), sessionId, null));

        List<DesktopControlPO> all = desktopControlDao.selectBySessionId(sessionId);
        Assert.assertEquals(3, all.size());
        Assert.assertTrue(all.stream().anyMatch(item -> item.getUserId() == null));

        // 生产读路径：listBySessionId 后再按 OwnershipPolicy 内存过滤归属，当前用户只见自己的记录。
        List<DesktopControlPO> own = all.stream()
                .filter(item -> OwnershipPolicy.canAccess("user-a", UserRole.USER, item.getUserId()))
                .toList();
        Assert.assertEquals(1, own.size());
        Assert.assertEquals("user-a", own.get(0).getUserId());

        List<DesktopControlPO> other = all.stream()
                .filter(item -> OwnershipPolicy.canAccess("user-c", UserRole.USER, item.getUserId()))
                .toList();
        Assert.assertEquals(0, other.size());
    }

    @Test
    public void adapterShouldPersistDesktopControlUserId() {
        String controlId = PREFIX + UUID.randomUUID();
        String sessionId = PREFIX + UUID.randomUUID();
        DesktopControlRecord record = new DesktopControlRecord();
        record.setControlId(controlId);
        record.setSessionId(sessionId);
        record.setUserId("user-a");
        record.setOwnerKey("owner-key");
        record.setSourceRunId("run-" + controlId);
        record.setSourceRequestId("request-" + controlId);
        record.setToolCallId("call-" + controlId);
        record.setReason("test");
        record.setStreamUrl("http://localhost/stream");
        record.setHoldUntil(1D);
        record.setStatus("PENDING");
        record.setAgentId("agent");

        new DesktopControlAdapter(desktopControlDao).insert(record);

        DesktopControlPO stored = desktopControlDao.selectByControlId(controlId);
        Assert.assertNotNull(stored);
        Assert.assertEquals("user-a", stored.getUserId());
    }

    @Test
    public void shouldReuseBrowserByOwnerAndRejectCrossUserRead() {
        String ownerKey = PREFIX + UUID.randomUUID();
        browserSessionDao.insert(browser(ownerKey, "user-a"));

        AiAgentBrowserSession own = browserSessionDao.queryByOwnerKeyAndUser(ownerKey, "user-a");
        Assert.assertNotNull(own);
        Assert.assertEquals("user-a", own.getUserId());
        Assert.assertNull(browserSessionDao.queryByOwnerKeyAndUser(ownerKey, "user-b"));
        // 同 owner 再次解析仍复用同一条远端映射。
        Assert.assertEquals(own.getId(), browserSessionDao.queryByOwnerKey(ownerKey).getId());

        int updated = browserSessionDao.updateLastUsedAt(ownerKey, LocalDateTime.now());
        Assert.assertEquals(1, updated);
    }

    private DesktopControlPO desktop(String controlId, String sessionId, String userId) {
        DesktopControlPO po = new DesktopControlPO();
        po.setControlId(controlId);
        po.setSessionId(sessionId);
        po.setUserId(userId);
        po.setOwnerKey("owner-key");
        po.setSourceRunId("run-" + controlId);
        po.setSourceRequestId("request-" + controlId);
        po.setToolCallId("call-" + controlId);
        po.setReason("test");
        po.setStreamUrl("http://localhost/stream");
        po.setHoldUntil(1D);
        po.setStatus("PENDING");
        po.setAgentId("agent");
        return po;
    }

    private AiAgentBrowserSession browser(String ownerKey, String userId) {
        AiAgentBrowserSession po = new AiAgentBrowserSession();
        po.setOwnerKey(ownerKey);
        po.setUserId(userId);
        po.setAgentSessionId("kernel-session-" + UUID.randomUUID());
        po.setAgentBrowserName("browser-" + UUID.randomUUID());
        po.setLastUsedAt(LocalDateTime.now());
        po.setCreateTime(LocalDateTime.now());
        po.setUpdateTime(LocalDateTime.now());
        return po;
    }

    @Configuration
    @MapperScan(basePackages = "com.flocier.infrastructure.dao", sqlSessionFactoryRef = "desktopSqlSessionFactory")
    static class MysqlTestConfiguration {

        @Bean
        DataSource desktopDataSource(Environment environment) {
            return DataSourceBuilder.create()
                    .driverClassName(environment.getRequiredProperty("spring.datasource.mysql.driver-class-name"))
                    .url(environment.getRequiredProperty("spring.datasource.mysql.url"))
                    .username(environment.getRequiredProperty("spring.datasource.mysql.username"))
                    .password(environment.getRequiredProperty("spring.datasource.mysql.password"))
                    .build();
        }

        @Bean
        SqlSessionFactory desktopSqlSessionFactory(DataSource desktopDataSource) throws Exception {
            SqlSessionFactoryBean factoryBean = new SqlSessionFactoryBean();
            factoryBean.setDataSource(desktopDataSource);
            factoryBean.setMapperLocations(new PathMatchingResourcePatternResolver()
                    .getResources("classpath:mybatis/mapper/*_mapper.xml"));
            return factoryBean.getObject();
        }
    }
}
