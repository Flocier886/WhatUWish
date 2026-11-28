package com.flocier.application.agent.auth;

import com.flocier.domain.user.adapter.repository.IUserAccountRepository;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.config.AuthProperties;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

/**
 * 首次启动引导管理员：仅在账号表为空且显式配置了登录名与密码时创建。
 * 密码只从配置注入，不写日志；未配置时保持无账号，等待显式注册或运维操作。
 */
@Slf4j
@Service
public class AdminBootstrapService {

    private final IUserAccountRepository accountRepository;
    private final PasswordPolicy passwordPolicy;
    private final AuthProperties authProperties;

    public AdminBootstrapService(IUserAccountRepository accountRepository, PasswordPolicy passwordPolicy,
                                 AuthProperties authProperties) {
        this.accountRepository = accountRepository;
        this.passwordPolicy = passwordPolicy;
        this.authProperties = authProperties;
    }

    @Transactional
    public Optional<AuthApplicationService.AccountView> initialize(Instant now) {
        AuthProperties.Bootstrap bootstrap = authProperties.getBootstrap();
        if (!StringUtils.hasText(bootstrap.getAdminLoginName())
                || !StringUtils.hasText(bootstrap.getAdminPassword())) {
            return Optional.empty();
        }
        if (accountRepository.countAccounts() > 0) {
            return Optional.empty();
        }

        String loginName = PasswordPolicy.normalizeLoginName(bootstrap.getAdminLoginName());
        passwordPolicy.validate(loginName, bootstrap.getAdminPassword());
        UserAccount account = UserAccount.builder()
                .userId(UUID.randomUUID().toString())
                .loginName(loginName)
                .passwordHash(passwordPolicy.encode(bootstrap.getAdminPassword()))
                .nickname(StringUtils.hasText(bootstrap.getAdminNickname())
                        ? bootstrap.getAdminNickname().trim() : loginName)
                .role(UserRole.ADMIN)
                .status(UserAccountStatus.ENABLED)
                .deleted(false)
                .createdAt(now)
                .updatedAt(now)
                .build();
        accountRepository.insert(account);
        log.info("已创建引导管理员账号 userId={} loginName={}", account.getUserId(), account.getLoginName());
        return Optional.of(new AuthApplicationService.AccountView(
                account.getUserId(), account.getLoginName(), account.getNickname(), account.getRole()));
    }
}
