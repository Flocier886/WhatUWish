package com.flocier.test.auth;

import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthenticationException;
import org.junit.After;
import org.junit.Assert;
import org.junit.Test;

import java.util.concurrent.atomic.AtomicReference;

public class UserRequestContextTest {

    private static final AuthenticatedUser ALICE =
            new AuthenticatedUser("user-alice", "session-a", UserRole.USER);
    private static final AuthenticatedUser ADMIN =
            new AuthenticatedUser("user-admin", "session-b", UserRole.ADMIN);

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void shouldBindReadAndClearIdentity() {
        UserRequestContext.bind(ALICE);

        Assert.assertSame(ALICE, UserRequestContext.current());
        Assert.assertEquals("user-alice", UserRequestContext.currentUserId());
        Assert.assertEquals("user-alice", UserRequestContext.requireUserId());

        UserRequestContext.clear();

        Assert.assertNull(UserRequestContext.current());
        Assert.assertNull(UserRequestContext.currentUserId());
    }

    @Test
    public void shouldRequireIdentityWhenMissing() {
        AuthenticationException error = Assert.assertThrows(AuthenticationException.class, UserRequestContext::require);
        Assert.assertEquals("UNAUTHENTICATED", error.getCode());
    }

    @Test
    public void shouldRestorePreviousIdentityAfterNestedBinding() {
        UserRequestContext.bind(ALICE);

        AuthenticatedUser previous = UserRequestContext.current();
        UserRequestContext.bind(ADMIN);
        Assert.assertEquals("user-admin", UserRequestContext.requireUserId());
        Assert.assertTrue(UserRequestContext.require().isAdmin());

        UserRequestContext.restore(previous);
        Assert.assertEquals("user-alice", UserRequestContext.requireUserId());
        Assert.assertFalse(UserRequestContext.require().isAdmin());

        UserRequestContext.restore(null);
        Assert.assertNull(UserRequestContext.current());
    }

    @Test
    public void shouldNotLeakIdentityToOtherThreads() throws Exception {
        UserRequestContext.bind(ALICE);
        AtomicReference<AuthenticatedUser> observed = new AtomicReference<>(ADMIN);

        Thread thread = new Thread(() -> observed.set(UserRequestContext.current()));
        thread.start();
        thread.join();

        Assert.assertNull(observed.get());
    }

    @Test
    public void shouldNotElevateUnknownRoleClaim() {
        Assert.assertEquals(UserRole.ADMIN, UserRole.fromClaim("admin"));
        Assert.assertEquals(UserRole.ADMIN, UserRole.fromClaim(" ADMIN "));
        Assert.assertEquals(UserRole.USER, UserRole.fromClaim("ROOT"));
        Assert.assertEquals(UserRole.USER, UserRole.fromClaim(null));
    }

    @Test
    public void shouldRejectBlankUserId() {
        Assert.assertThrows(IllegalArgumentException.class,
                () -> new AuthenticatedUser("  ", "session", UserRole.USER));
        AuthenticatedUser user = new AuthenticatedUser(" user-1 ", null, null);
        Assert.assertEquals("user-1", user.getUserId());
        Assert.assertEquals(UserRole.USER, user.getRole());
        Assert.assertNull(user.getSessionId());
    }
}
