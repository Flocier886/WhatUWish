package com.flocier.test.support;

import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.Environment;

/**
 * 在 Spring 上下文刷新、任何 Bean（含 DataSource / 启动对账）创建之前校验 MySQL 目标 schema。
 *
 * <p>从 {@code applicationContext.getEnvironment()} 读取 profile 覆盖后的
 * {@code spring.datasource.mysql.url}，失败时抛出 {@link IllegalStateException}。
 * 异常消息沿用 {@link TestSchemaGuard}，只包含数据库名或固定提示，不包含完整 URL、
 * 用户名或密码。</p>
 *
 * <p>注册方式：{@code @ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)}。</p>
 */
public final class TemporarySchemaContextInitializer
        implements ApplicationContextInitializer<ConfigurableApplicationContext> {

    @Override
    public void initialize(ConfigurableApplicationContext applicationContext) {
        Environment environment = applicationContext.getEnvironment();
        TestSchemaGuard.assertTemporarySchema(
                environment.getRequiredProperty("spring.datasource.mysql.url"));
    }
}
