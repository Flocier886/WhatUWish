package com.flocier.test.auth;

import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.junit.Assert;
import org.junit.Test;

/**
 * 统一空归属策略的直接矩阵：
 * 普通用户读空归属被拒绝、管理员读空归属放行、管理员读他人同样被拒绝。
 */
public class OwnershipPolicyTest {

    @Test
    public void normalUserCanOnlyAccessOwnData() {
        Assert.assertTrue(OwnershipPolicy.canAccess("user-a", UserRole.USER, "user-a"));
        Assert.assertFalse(OwnershipPolicy.canAccess("user-a", UserRole.USER, "user-b"));
    }

    @Test
    public void adminCanAccessLegacyButNotAnotherUsersData() {
        Assert.assertTrue(OwnershipPolicy.canAccess("admin", UserRole.ADMIN, null));
        Assert.assertTrue(OwnershipPolicy.canAccess("admin", UserRole.ADMIN, " "));
        Assert.assertFalse(OwnershipPolicy.canAccess("admin", UserRole.ADMIN, "user-b"));
        Assert.assertTrue(OwnershipPolicy.canAccess("admin", UserRole.ADMIN, "admin"));
    }

    @Test
    public void normalUserCannotAccessLegacyData() {
        Assert.assertFalse(OwnershipPolicy.canAccess("user-a", UserRole.USER, null));
        Assert.assertFalse(OwnershipPolicy.canAccess("user-a", UserRole.USER, ""));
        Assert.assertTrue(OwnershipPolicy.isLegacyOwner(null));
        Assert.assertFalse(OwnershipPolicy.isLegacyOwner("user-a"));
    }

    @Test
    public void missingIdentityIsAlwaysDenied() {
        Assert.assertFalse(OwnershipPolicy.canAccess(null, UserRole.ADMIN, null));
        Assert.assertFalse(OwnershipPolicy.canAccess("", UserRole.ADMIN, "admin"));
        try {
            OwnershipPolicy.requireAccess(null, UserRole.ADMIN, "admin");
            Assert.fail("未认证不应通过归属校验");
        } catch (AuthenticationException expected) {
            Assert.assertEquals("UNAUTHENTICATED", expected.getCode());
        }
    }

    @Test
    public void denyIsAlwaysReportedAsResourceNotFound() {
        try {
            OwnershipPolicy.requireAccess("admin", UserRole.ADMIN, "user-b");
            Assert.fail("管理员读取他人数据必须被拒绝");
        } catch (ResourceAccessDeniedException expected) {
            Assert.assertEquals("RESOURCE_NOT_FOUND", expected.getCode());
        }
        try {
            OwnershipPolicy.requireAccess("user-a", UserRole.USER, null);
            Assert.fail("普通用户读取空归属历史必须被拒绝");
        } catch (ResourceAccessDeniedException expected) {
            Assert.assertEquals("RESOURCE_NOT_FOUND", expected.getCode());
        }
        OwnershipPolicy.requireAccess("admin", UserRole.ADMIN, null);
        OwnershipPolicy.requireAccess("user-a", UserRole.USER, "user-a");
    }
}
