package com.flocier.test.auth;

import com.flocier.application.agent.auth.PasswordPolicy;
import com.flocier.types.auth.exception.PasswordPolicyException;
import org.junit.Assert;
import org.junit.Test;

public class PasswordPolicyTest {

    private final PasswordPolicy policy = new PasswordPolicy();

    @Test
    public void shouldHashCompliantPasswordAndVerifyIt() {
        policy.validate("alice", "correct-horse");

        String hash = policy.encode("correct-horse");

        Assert.assertNotEquals("correct-horse", hash);
        Assert.assertTrue(hash.startsWith("$2"));
        Assert.assertTrue(policy.matches("correct-horse", hash));
        Assert.assertFalse(policy.matches("wrong-password", hash));
        Assert.assertNotEquals(hash, policy.encode("correct-horse"));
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
    public void shouldRejectMalformedHashWithoutThrowing() {
        Assert.assertFalse(policy.matches("correct-horse", "not-a-bcrypt-hash"));
        Assert.assertFalse(policy.matches("correct-horse", null));
    }

    @Test
    public void shouldNormalizeLoginName() {
        Assert.assertEquals("alice", PasswordPolicy.normalizeLoginName("  ALICE  "));
        Assert.assertNull(PasswordPolicy.normalizeLoginName(null));
    }
}
