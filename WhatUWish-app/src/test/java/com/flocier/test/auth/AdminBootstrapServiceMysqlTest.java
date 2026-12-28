package com.flocier.test.auth;

import com.flocier.application.agent.auth.AdminBootstrapService;
import com.flocier.application.agent.auth.PasswordPolicy;
import com.flocier.domain.user.adapter.repository.IUserAccountRepository;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.infrastructure.adapter.repository.mysql.UserAccountRepository;
import com.flocier.infrastructure.dao.IUserAccountDao;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.config.AuthProperties;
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
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.EnableTransactionManagement;

import javax.sql.DataSource;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

/**
 * 真实 MySQL 验证引导管理员昵称自愈：只更新引导登录名对应且昵称含 U+FFFD 的行，
 * 正常昵称与普通用户不被改写，update_time 同步刷新。
 *
 * <p>写入前由 {@link TemporarySchemaContextInitializer} 与 {@link #requireTemporarySchema()}
 * 双重确认目标 schema 是临时 schema；共享 dev schema 只读。</p>
 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(classes = AdminBootstrapServiceMysqlTest.MysqlTestConfiguration.class,
        webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("dev")
public class AdminBootstrapServiceMysqlTest {

    private static final String LOGIN_PREFIX = "it-t504-";

    @Autowired
    private IUserAccountRepository accountRepository;

    @Autowired
    private AdminBootstrapService adminBootstrapService;

    @Autowired
    private AuthProperties authProperties;

    @Autowired
    private DataSource dataSource;

    @Autowired
    private Environment environment;

    private boolean temporarySchemaVerified;
    private JdbcTemplate jdbcTemplate;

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
        jdbcTemplate = new JdbcTemplate(dataSource);
        temporarySchemaVerified = true;
    }

    @After
    public void cleanup() {
        if (!temporarySchemaVerified) {
            return;
        }
        jdbcTemplate.update("DELETE FROM user_account WHERE login_name LIKE ?", LOGIN_PREFIX + "%");
        authProperties.getBootstrap().setAdminLoginName("");
        authProperties.getBootstrap().setAdminPassword("");
        authProperties.getBootstrap().setAdminNickname("管理员");
    }

    @Test
    public void shouldHealCorruptedNicknameOfExistingBootstrapAdminInMysql() {
        Instant base = Instant.now().truncatedTo(ChronoUnit.MILLIS).minusSeconds(3600);
        String loginName = LOGIN_PREFIX + "admin-" + UUID.randomUUID().toString().substring(0, 8);
        accountRepository.insert(UserAccount.builder()
                .userId(UUID.randomUUID().toString())
                .loginName(loginName)
                .passwordHash("hash")
                .nickname("管理\uFFFD员")
                .role(UserRole.ADMIN)
                .status(UserAccountStatus.ENABLED)
                .deleted(false)
                .createdAt(base)
                .updatedAt(base)
                .build());
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        authProperties.getBootstrap().setAdminLoginName(loginName);
        authProperties.getBootstrap().setAdminPassword("admin-secret-123");
        authProperties.getBootstrap().setAdminNickname("修复管理员");

        Assert.assertTrue(adminBootstrapService.initialize(now).isEmpty());

        UserAccount healed = accountRepository.findByLoginName(loginName).orElseThrow();
        Assert.assertEquals("修复管理员", healed.getNickname());
        Assert.assertEquals(now, healed.getUpdatedAt());
    }

    @Test
    public void shouldNotTouchRegularUserOrNormalNicknameInMysql() {
        Instant base = Instant.now().truncatedTo(ChronoUnit.MILLIS).minusSeconds(3600);
        String adminLogin = LOGIN_PREFIX + "admin-" + UUID.randomUUID().toString().substring(0, 8);
        String userLogin = LOGIN_PREFIX + "user-" + UUID.randomUUID().toString().substring(0, 8);
        accountRepository.insert(UserAccount.builder()
                .userId(UUID.randomUUID().toString())
                .loginName(adminLogin)
                .passwordHash("hash")
                .nickname("超级管理员")
                .role(UserRole.ADMIN)
                .status(UserAccountStatus.ENABLED)
                .deleted(false)
                .createdAt(base)
                .updatedAt(base)
                .build());
        accountRepository.insert(UserAccount.builder()
                .userId(UUID.randomUUID().toString())
                .loginName(userLogin)
                .passwordHash("hash")
                .nickname("Ali\uFFFDe")
                .role(UserRole.USER)
                .status(UserAccountStatus.ENABLED)
                .deleted(false)
                .createdAt(base)
                .updatedAt(base)
                .build());
        authProperties.getBootstrap().setAdminLoginName(adminLogin);
        authProperties.getBootstrap().setAdminPassword("admin-secret-123");
        authProperties.getBootstrap().setAdminNickname("另一个名字");

        Assert.assertTrue(adminBootstrapService.initialize(base.plusSeconds(7200)).isEmpty());

        UserAccount admin = accountRepository.findByLoginName(adminLogin).orElseThrow();
        Assert.assertEquals("超级管理员", admin.getNickname());
        Assert.assertEquals(base, admin.getUpdatedAt());
        UserAccount user = accountRepository.findByLoginName(userLogin).orElseThrow();
        Assert.assertEquals("Ali\uFFFDe", user.getNickname());
        Assert.assertEquals(base, user.getUpdatedAt());
    }

    @Configuration
    @MapperScan(basePackages = "com.flocier.infrastructure.dao", sqlSessionFactoryRef = "authSqlSessionFactory")
    @EnableTransactionManagement
    static class MysqlTestConfiguration {

        @Bean
        DataSource authDataSource(Environment environment) {
            return DataSourceBuilder.create()
                    .driverClassName(environment.getRequiredProperty("spring.datasource.mysql.driver-class-name"))
                    .url(environment.getRequiredProperty("spring.datasource.mysql.url"))
                    .username(environment.getRequiredProperty("spring.datasource.mysql.username"))
                    .password(environment.getRequiredProperty("spring.datasource.mysql.password"))
                    .build();
        }

        @Bean
        SqlSessionFactory authSqlSessionFactory(DataSource authDataSource) throws Exception {
            SqlSessionFactoryBean factoryBean = new SqlSessionFactoryBean();
            factoryBean.setDataSource(authDataSource);
            factoryBean.setMapperLocations(new PathMatchingResourcePatternResolver()
                    .getResources("classpath:mybatis/mapper/*_mapper.xml"));
            return factoryBean.getObject();
        }

        @Bean
        PlatformTransactionManager transactionManager(DataSource authDataSource) {
            return new DataSourceTransactionManager(authDataSource);
        }

        @Bean
        IUserAccountRepository userAccountRepository(IUserAccountDao dao) {
            return new UserAccountRepository(dao);
        }

        @Bean
        AuthProperties authProperties() {
            AuthProperties properties = new AuthProperties();
            properties.getJwt().setSecret("test-only-t504-secret-0123456789-abcdefghijklmnopqrstuvwxyz");
            return properties;
        }

        @Bean
        PasswordPolicy passwordPolicy() {
            return new PasswordPolicy();
        }

        @Bean
        AdminBootstrapService adminBootstrapService(IUserAccountRepository accountRepository,
                                                    PasswordPolicy passwordPolicy,
                                                    AuthProperties authProperties) {
            return new AdminBootstrapService(accountRepository, passwordPolicy, authProperties);
        }
    }
}
