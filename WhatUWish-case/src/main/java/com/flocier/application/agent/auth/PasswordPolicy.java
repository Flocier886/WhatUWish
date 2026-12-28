package com.flocier.application.agent.auth;

import com.flocier.types.auth.exception.PasswordPolicyException;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * 密码策略：8 到 72 字节（BCrypt 上限），不得与登录名相同，
 * 且至少包含一个 ASCII 数字与一个 ASCII 英文字母；
 * 只保存 BCrypt 单向哈希，任何路径都不保存明文或可逆密文。
 */
@Component
public class PasswordPolicy {

    public static final int MIN_LENGTH = 8;
    /** BCrypt 只使用前 72 字节，超长部分会被静默截断，因此直接拒绝。 */
    public static final int MAX_BYTES = 72;
    private static final int BCRYPT_STRENGTH = 10;

    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder(BCRYPT_STRENGTH);

    public void validate(String loginName, String rawPassword) {
        if (!StringUtils.hasText(rawPassword)) {
            throw new PasswordPolicyException("PASSWORD_TOO_SHORT", "密码至少 8 个字符");
        }
        int bytes = rawPassword.getBytes(StandardCharsets.UTF_8).length;
        if (bytes < MIN_LENGTH) {
            throw new PasswordPolicyException("PASSWORD_TOO_SHORT", "密码至少 8 个字符");
        }
        if (bytes > MAX_BYTES) {
            throw new PasswordPolicyException("PASSWORD_TOO_LONG", "密码不得超过 72 字节");
        }
        if (StringUtils.hasText(loginName)
                && rawPassword.trim().toLowerCase(Locale.ROOT).equals(loginName.trim().toLowerCase(Locale.ROOT))) {
            throw new PasswordPolicyException("PASSWORD_SAME_AS_LOGIN", "密码不得与登录名相同");
        }
        validateComplexity(rawPassword);
    }

    /** 复杂度只认 ASCII 数字与 ASCII 英文字母；中文、全角数字或符号不能替代这两类。 */
    private void validateComplexity(String rawPassword) {
        boolean hasDigit = false;
        boolean hasLetter = false;
        for (int i = 0; i < rawPassword.length(); i++) {
            char ch = rawPassword.charAt(i);
            if (ch >= '0' && ch <= '9') {
                hasDigit = true;
            } else if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
                hasLetter = true;
            }
            if (hasDigit && hasLetter) {
                return;
            }
        }
        if (!hasDigit && !hasLetter) {
            throw new PasswordPolicyException("PASSWORD_COMPLEXITY", "密码需同时包含数字和英文字母");
        }
        if (!hasDigit) {
            throw new PasswordPolicyException("PASSWORD_MISSING_DIGIT", "密码还需包含至少一个数字");
        }
        throw new PasswordPolicyException("PASSWORD_MISSING_LETTER", "密码还需包含至少一个英文字母");
    }

    public String encode(String rawPassword) {
        return encoder.encode(rawPassword);
    }

    public boolean matches(String rawPassword, String passwordHash) {
        if (!StringUtils.hasText(rawPassword) || !StringUtils.hasText(passwordHash)) {
            return false;
        }
        try {
            return encoder.matches(rawPassword, passwordHash);
        } catch (IllegalArgumentException malformedHash) {
            return false;
        }
    }

    /** 登录名统一去除首尾空白并转小写，保证唯一性与密码比较一致。 */
    public static String normalizeLoginName(String loginName) {
        return loginName == null ? null : loginName.trim().toLowerCase(Locale.ROOT);
    }
}
