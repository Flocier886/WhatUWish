package com.flocier.test;

import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import lombok.extern.slf4j.Slf4j;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.env.Environment;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;

/**
 * 全上下文启动冒烟测试。
 *
 * <p>D145：与 live 测试统一使用随机端口真实 Servlet 容器（{@code BrowserRelayWebSocketConfig}
 * 依赖 {@code ServerContainer}，MOCK 环境无法启动），并显式声明 dev profile 与临时 schema 守卫，
 * 避免依赖 application.yml 默认 profile 或误连共享 MySQL。</p>
 */
@Slf4j
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("dev")
public class ApiTest {

    @Autowired
    private Environment environment;

    /** 上下文启动会在临时 schema 内运行启动对账；刷新前由 initializer 校验，这里再校验配置值。 */
    @Before
    public void requireTemporarySchema() {
        TestSchemaGuard.assertTemporarySchema(
                environment.getRequiredProperty("spring.datasource.mysql.url"));
    }

    @Test
    public void test() {
        log.info("测试完成");
    }

}
