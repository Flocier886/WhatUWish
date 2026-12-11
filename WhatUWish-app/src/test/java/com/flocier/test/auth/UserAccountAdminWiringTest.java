package com.flocier.test.auth;

import com.flocier.application.agent.auth.RefreshTokenService;
import com.flocier.application.agent.auth.UserAccountAdminService;
import com.flocier.domain.user.adapter.repository.IUserAccountRepository;
import com.flocier.test.auth.support.InMemoryUserAccountRepository;
import com.flocier.trigger.http.admin.UserAccountAdminController;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;

/**
 * 真实 Spring 装配回归：新增的管理端 service + controller 必须能通过构造器注入启动。
 * 手工 {@code new} 的单测无法发现缺 bean、构造函数歧义等启动期错误。
 */
public class UserAccountAdminWiringTest {

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(WiringConfiguration.class);

    @Test
    public void shouldStartWithAdminServiceAndControllerBeans() {
        runner.run(context -> {
            Assert.assertNull("Spring 上下文启动失败: " + context.getStartupFailure(),
                    context.getStartupFailure());
            Assert.assertNotNull(context.getBean(UserAccountAdminService.class));
            Assert.assertNotNull(context.getBean(UserAccountAdminController.class));
            Assert.assertNotNull(context.getBean(IUserAccountRepository.class));
        });
    }

    @Configuration
    @Import({UserAccountAdminService.class, UserAccountAdminController.class})
    static class WiringConfiguration {

        @Bean
        IUserAccountRepository userAccountRepository() {
            return new InMemoryUserAccountRepository();
        }

        @Bean
        RefreshTokenService refreshTokenService() {
            return Mockito.mock(RefreshTokenService.class);
        }
    }
}
