package com.flocier.test.trigger;

import com.flocier.domain.agent.runtime.agent.react.ReActToolBatchExecutor;
import com.flocier.trigger.http.admin.ReActToolMetricsAdminController;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.result.MockMvcResultMatchers;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.Map;

/** T-20261205-02 P3：指标接口必须能按显式参数名绑定，不再因缺 -parameters 返回 400。 */
public class ReActToolMetricsAdminControllerTest {

    private ReActToolBatchExecutor executor;
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        executor = Mockito.mock(ReActToolBatchExecutor.class);
        Mockito.when(executor.metricsSnapshot("user-1", "run-1", "trace-1", 20))
                .thenReturn(Map.of("active", 0, "queue", 0));
        ReActToolMetricsAdminController controller = new ReActToolMetricsAdminController();
        ReflectionTestUtils.setField(controller, "toolBatchExecutor", executor);
        mockMvc = MockMvcBuilders.standaloneSetup(controller).build();
    }

    @Test
    public void shouldBindQueryParametersAndReturnMetrics() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/admin/runtime/tool-executor-metrics")
                        .param("userId", "user-1")
                        .param("runId", "run-1")
                        .param("traceId", "trace-1")
                        .param("limit", "20"))
                .andExpect(MockMvcResultMatchers.status().isOk())
                .andExpect(MockMvcResultMatchers.jsonPath("$.data.active").value(0))
                .andExpect(MockMvcResultMatchers.jsonPath("$.data.queue").value(0));

        Mockito.verify(executor).metricsSnapshot("user-1", "run-1", "trace-1", 20);
    }
}
