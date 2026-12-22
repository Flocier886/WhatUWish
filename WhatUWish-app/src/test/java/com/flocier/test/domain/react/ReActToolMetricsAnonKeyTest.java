package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.agent.react.ReActToolBatchExecutor;
import org.junit.Test;

import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * D250：匿名任务（无 runId）的指标聚合 key 不再拼接明文 userId/traceId，
 * 也不生成 {@code null::null}；有 runId 的既有聚合 key 保持不变。
 */
public class ReActToolMetricsAnonKeyTest {

    @Test
    public void anonymousAggregationKeyIsHashedWhileRunIdKeyStaysStable() throws Exception {
        Object metrics = newMetrics();
        Map<String, Object> runs = runs(metrics);

        invokeEnqueued(metrics, new ReActToolBatchExecutor.Identity("user-secret", "run-1", "trace-secret"));
        assertEquals(1, runs.size());
        assertTrue("有 runId 时保持原 key", runs.containsKey("run-1"));

        invokeEnqueued(metrics, new ReActToolBatchExecutor.Identity("user-secret", null, "trace-secret"));
        assertEquals(2, runs.size());
        String anonA = runs.keySet().stream().filter(key -> key.startsWith("anon:")).findFirst().orElseThrow();
        assertFalse("匿名 key 不得包含明文 userId", anonA.contains("user-secret"));
        assertFalse("匿名 key 不得包含明文 traceId", anonA.contains("trace-secret"));
        assertFalse("匿名 key 不得落成 null::null", anonA.contains("null::null"));

        // 同一匿名身份再次进入仍聚合到同一个桶。
        invokeEnqueued(metrics, new ReActToolBatchExecutor.Identity("user-secret", null, "trace-secret"));
        assertEquals("相同匿名身份应复用同一 key", 2, runs.size());

        // 不同用户/不同 trace 必须分开，且不通过明文拼接暴露身份。
        invokeEnqueued(metrics, new ReActToolBatchExecutor.Identity("user-other", null, "trace-secret"));
        assertEquals(3, runs.size());
        String anonB = runs.keySet().stream()
                .filter(key -> key.startsWith("anon:") && !key.equals(anonA))
                .findFirst().orElseThrow();
        assertFalse(anonB.contains("user-other"));
        assertFalse(anonB.contains("trace-secret"));

        // 空字符串 runId 同样走匿名摘要，不产生空 key。
        invokeEnqueued(metrics, new ReActToolBatchExecutor.Identity("user-secret", "", "trace-secret"));
        assertEquals("空 runId 与 null runId 的同一匿名身份聚合一致", 3, runs.size());
        for (String key : runs.keySet()) {
            assertNotNull(key);
            assertFalse("指标 key 不得为空", key.isBlank());
        }
    }

    private static Object newMetrics() throws Exception {
        Class<?> type = Class.forName("com.flocier.domain.agent.runtime.agent.react.ReActToolMetrics");
        Constructor<?> constructor = type.getDeclaredConstructor(int.class);
        constructor.setAccessible(true);
        return constructor.newInstance(2048);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> runs(Object metrics) throws Exception {
        var field = metrics.getClass().getDeclaredField("runs");
        field.setAccessible(true);
        return (Map<String, Object>) field.get(metrics);
    }

    private static void invokeEnqueued(Object metrics, ReActToolBatchExecutor.Identity identity) throws Exception {
        Method method = metrics.getClass().getDeclaredMethod("enqueued", ReActToolBatchExecutor.Identity.class);
        method.setAccessible(true);
        method.invoke(metrics, identity);
    }
}
