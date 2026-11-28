package com.flocier.test.auth;

import com.flocier.application.agent.auth.UserContextScope;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import org.junit.After;
import org.junit.Assert;
import org.junit.Test;
import org.slf4j.MDC;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

public class UserContextScopeTest {

    private static final AuthenticatedUser ALICE =
            new AuthenticatedUser("user-alice", "session-a", UserRole.USER);
    private static final AuthenticatedUser BOB =
            new AuthenticatedUser("user-bob", "session-b", UserRole.USER);

    @After
    public void cleanup() {
        UserRequestContext.clear();
        MDC.clear();
    }

    @Test
    public void shouldBindDuringTaskAndRestoreAfterwards() {
        UserRequestContext.bind(ALICE);
        MDC.put("traceId", "trace-1");

        String observed = UserContextScope.call(BOB, () ->
                UserRequestContext.currentUserId() + "|" + MDC.get(UserContextScope.MDC_USER_ID));

        Assert.assertEquals("user-bob|user-bob", observed);
        Assert.assertEquals("user-alice", UserRequestContext.currentUserId());
        Assert.assertEquals("trace-1", MDC.get("traceId"));
        Assert.assertNull(MDC.get(UserContextScope.MDC_USER_ID));
    }

    @Test
    public void shouldPropagateCapturedMdcAndCleanThreadPool() throws Exception {
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            int tasks = 40;
            CountDownLatch start = new CountDownLatch(1);
            List<Future<String>> futures = new ArrayList<>();
            for (int i = 0; i < tasks; i++) {
                AuthenticatedUser user = i % 2 == 0 ? ALICE : BOB;
                String traceId = "trace-" + i;
                futures.add(executor.submit(() -> {
                    start.await();
                    Map<String, String> capturedMdc = Map.of("traceId", traceId);
                    return UserContextScope.call(user, capturedMdc,
                            () -> UserRequestContext.currentUserId() + "|" + MDC.get(UserContextScope.MDC_USER_ID)
                                    + "|" + MDC.get("traceId"));
                }));
            }
            start.countDown();

            for (int i = 0; i < tasks; i++) {
                String expectedUser = i % 2 == 0 ? "user-alice" : "user-bob";
                Assert.assertEquals(expectedUser + "|" + expectedUser + "|trace-" + i,
                        futures.get(i).get(5, TimeUnit.SECONDS));
            }
            // 任务结束后线程池中的身份与 MDC 必须已经清理，不残留到下一个任务。
            Future<String> after = executor.submit(() ->
                    String.valueOf(UserRequestContext.currentUserId()) + "|" + MDC.get(UserContextScope.MDC_USER_ID));
            Assert.assertEquals("null|null", after.get(5, TimeUnit.SECONDS));
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    public void shouldClearIdentityWhenTaskHasNoUser() {
        UserRequestContext.bind(ALICE);

        String observed = UserContextScope.call(null, () -> String.valueOf(UserRequestContext.currentUserId()));

        Assert.assertEquals("null", observed);
        Assert.assertEquals("user-alice", UserRequestContext.currentUserId());
    }
}
