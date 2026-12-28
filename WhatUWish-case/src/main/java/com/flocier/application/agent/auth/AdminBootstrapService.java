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
 * 昵称含替换字符 U+FFFD 或为空时回退默认昵称，避免把损坏的编码写入账号表；
 * 已有账号时仅自愈引导管理员登录名对应且昵称已损坏的行。
 */
@Slf4j
@Service
public class AdminBootstrapService {

    private static final String DEFAULT_ADMIN_NICKNAME = "管理员";
    private static final char REPLACEMENT_CHAR = '\uFFFD';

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
        String loginName = PasswordPolicy.normalizeLoginName(bootstrap.getAdminLoginName());
        String nickname = resolveNickname(bootstrap.getAdminNickname(), loginName);
        if (accountRepository.countAccounts() > 0) {
            healDamagedAdminNickname(loginName, nickname, now);
            return Optional.empty();
        }

        passwordPolicy.validate(loginName, bootstrap.getAdminPassword());
        UserAccount account = UserAccount.builder()
                .userId(UUID.randomUUID().toString())
                .loginName(loginName)
                .passwordHash(passwordPolicy.encode(bootstrap.getAdminPassword()))
                .nickname(nickname)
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

    /** 配置昵称损坏或为空时回退默认值，日志只记录登录名，不输出密码等敏感值。 */
    private String resolveNickname(String configuredNickname, String loginName) {
        if (!StringUtils.hasText(configuredNickname)) {
            log.warn("引导管理员昵称配置为空，已回退为默认昵称 loginName={}", loginName);
            return DEFAULT_ADMIN_NICKNAME;
        }
        String trimmed = configuredNickname.trim();
        if (containsReplacementChar(trimmed)) {
            log.warn("引导管理员昵称配置包含无效替换字符，已回退为默认昵称 loginName={}", loginName);
            return DEFAULT_ADMIN_NICKNAME;
        }
        return trimmed;
    }

    /** 只修复引导管理员登录名对应且昵称含 U+FFFD 的 ADMIN 存量行；正常昵称与其他账号不触碰。 */
    private void healDamagedAdminNickname(String loginName, String resolvedNickname, Instant now) {
        accountRepository.findByLoginName(loginName).ifPresent(account -> {
            if (account.getRole() != UserRole.ADMIN || !containsReplacementChar(account.getNickname())) {
                return;
            }
            account.setNickname(resolvedNickname);
            account.setUpdatedAt(now);
            accountRepository.update(account);
            log.warn("检测到引导管理员昵称包含无效替换字符，已自愈为合法昵称 userId={} loginName={}",
                    account.getUserId(), loginName);
        });
    }

    private static boolean containsReplacementChar(String value) {
        return value != null && value.indexOf(REPLACEMENT_CHAR) >= 0;
    }
}
