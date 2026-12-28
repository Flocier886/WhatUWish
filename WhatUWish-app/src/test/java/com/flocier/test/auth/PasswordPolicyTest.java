package com.flocier.test.auth;

import com.flocier.application.agent.auth.PasswordPolicy;
import com.flocier.types.auth.exception.PasswordPolicyException;
import org.junit.Assert;
import org.junit.Test;

public class PasswordPolicyTest {

    private static final String COMPLIANT = "correct-horse-1";
    private final PasswordPolicy policy = new PasswordPolicy();

    @Test
    public void shouldHashCompliantPasswordAndVerifyIt() {
        policy.validate("alice", COMPLIANT);

        String hash = policy.encode(COMPLIANT);

        Assert.assertNotEquals(COMPLIANT, hash);
        Assert.assertTrue(hash.startsWith("$2"));
        Assert.assertTrue(policy.matches(COMPLIANT, hash));
        Assert.assertFalse(policy.matches("wrong-password", hash));
        Assert.assertNotEquals(hash, policy.encode(COMPLIANT));
    }

    @Test
    public void shouldRejectPasswordsBelowMinimum() {
        PasswordPolicyException error = Assert.assertThrows(PasswordPolicyException.class,
                () -> policy.validate("alice", "short"));
        Assert.assertEquals("PASSWORD_TOO_SHORT", error.getCode());

        Assert.assertThrows(PasswordPolicyException.class, () -> policy.validate("alice", ""));
        Assert.assertThrows(PasswordPolicyException.class, () -> policy.validate("alice", null));
    }

    @Test
    public void shouldRejectPasswordLongerThanBcryptLimit() {
        String tooLong = "a".repeat(73);
        PasswordPolicyException error = Assert.assertThrows(PasswordPolicyException.class,
                () -> policy.validate("alice", tooLong));
        Assert.assertEquals("PASSWORD_TOO_LONG", error.getCode());
    }

    @Test
    public void shouldRejectPasswordEqualToNormalizedLoginName() {
        PasswordPolicyException error = Assert.assertThrows(PasswordPolicyException.class,
                () -> policy.validate(" Alice-Login ", "alice-login"));
        Assert.assertEquals("PASSWORD_SAME_AS_LOGIN", error.getCode());
    }

    @Test
    public void shouldRejectDigitsOnlyPassword() {
        PasswordPolicyException error = Assert.assertThrows(PasswordPolicyException.class,
                () -> policy.validate("alice", "12345678"));
        Assert.assertEquals("PASSWORD_MISSING_LETTER", error.getCode());
        Assert.assertEquals("密码还需包含至少一个英文字母", error.getMessage());
    }

    @Test
    public void shouldRejectLettersOnlyPassword() {
        PasswordPolicyException error = Assert.assertThrows(PasswordPolicyException.class,
                () -> policy.validate("alice", "abcdefgh"));
        Assert.assertEquals("PASSWORD_MISSING_DIGIT", error.getCode());
        Assert.assertEquals("密码还需包含至少一个数字", error.getMessage());
    }

    @Test
    public void shouldRejectPasswordMissingBothDigitAndLetter() {
        PasswordPolicyException symbolsOnly = Assert.assertThrows(PasswordPolicyException.class,
                () -> policy.validate("alice", "!!!!!!!!"));
        Assert.assertEquals("PASSWORD_COMPLEXITY", symbolsOnly.getCode());
        Assert.assertEquals("密码需同时包含数字和英文字母", symbolsOnly.getMessage());

        // 中文与全角数字不能替代 ASCII 数字/英文字母。
        PasswordPolicyException nonAscii = Assert.assertThrows(PasswordPolicyException.class,
                () -> policy.validate("alice", "中文密码１２３"));
        Assert.assertEquals("PASSWORD_COMPLEXITY", nonAscii.getCode());
        Assert.assertEquals("密码需同时包含数字和英文字母", nonAscii.getMessage());
    }

    @Test
    public void shouldAcceptMixedPassword() {
        policy.validate("alice", "abc12345");
        policy.validate("alice", "ABCdef12");
        policy.validate("alice", "1!a!b!c!");
    }

    @Test
    public void shouldEnforceByteBoundariesWithComplexity() {
        // 长度优先于复杂度：过短先报 PASSWORD_TOO_SHORT。
        PasswordPolicyException tooShort = Assert.assertThrows(PasswordPolicyException.class,
                () -> policy.validate("alice", "abc1234"));
        Assert.assertEquals("PASSWORD_TOO_SHORT", tooShort.getCode());
        Assert.assertEquals("PASSWORD_TOO_SHORT", Assert.assertThrows(PasswordPolicyException.class,
                () -> policy.validate("alice", "1234567")).getCode());
        Assert.assertEquals("PASSWORD_TOO_SHORT", Assert.assertThrows(PasswordPolicyException.class,
                () -> policy.validate("alice", "abcdefg")).getCode());

        policy.validate("alice", "abc12345");

        String maxBytes = "a1" + "x".repeat(70);
        Assert.assertEquals(72, maxBytes.getBytes(java.nio.charset.StandardCharsets.UTF_8).length);
        policy.validate("alice", maxBytes);

        String overMax = "a1" + "x".repeat(71);
        Assert.assertEquals(73, overMax.getBytes(java.nio.charset.StandardCharsets.UTF_8).length);
        PasswordPolicyException tooLong = Assert.assertThrows(PasswordPolicyException.class,
                () -> policy.validate("alice", overMax));
        Assert.assertEquals("PASSWORD_TOO_LONG", tooLong.getCode());
    }

    @Test
    public void shouldRejectMalformedHashWithoutThrowing() {
        Assert.assertFalse(policy.matches(COMPLIANT, "not-a-bcrypt-hash"));
        Assert.assertFalse(policy.matches(COMPLIANT, null));
    }

    @Test
    public void shouldNormalizeLoginName() {
        Assert.assertEquals("alice", PasswordPolicy.normalizeLoginName("  ALICE  "));
        Assert.assertNull(PasswordPolicy.normalizeLoginName(null));
    }
}
