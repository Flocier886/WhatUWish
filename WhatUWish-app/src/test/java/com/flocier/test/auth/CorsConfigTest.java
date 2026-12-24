package com.flocier.test.auth;

import com.flocier.config.WebCorsConfig;
import com.flocier.types.web.config.CorsProperties;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.junit4.SpringRunner;
import org.springframework.test.web.servlet.MockMvc;

import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 统一 CORS 的允许来源、凭据头与预检响应。 */
@RunWith(SpringRunner.class)
@WebMvcTest(controllers = CorsPingController.class)
@Import({WebCorsConfig.class, CorsConfigTest.TestConfig.class, CorsPingController.class})
@ActiveProfiles("dev")
@TestPropertySource(properties = {"app.cors.allowed-origins=http://localhost:5173,http://127.0.0.1:5173"})
public class CorsConfigTest {

    @Autowired
    private MockMvc mockMvc;

    @Test
    public void shouldAllowConfiguredOriginWithCredentialsOnPreflight() throws Exception {
        mockMvc.perform(options("/api/v1/ping")
                        .header("Origin", "http://localhost:5173")
                        .header("Access-Control-Request-Method", "GET"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"))
                .andExpect(header().string("Access-Control-Allow-Credentials", "true"))
                .andExpect(header().string("Access-Control-Max-Age", "3600"));
    }

    @Test
    public void shouldRejectUnconfiguredOrigin() throws Exception {
        mockMvc.perform(options("/api/v1/ping")
                        .header("Origin", "http://evil.example")
                        .header("Access-Control-Request-Method", "GET"))
                .andExpect(status().isForbidden())
                .andExpect(header().doesNotExist("Access-Control-Allow-Origin"));
    }

    @Test
    public void shouldAllowHeadPreflightForCrossOriginPreviewRequests() throws Exception {
        mockMvc.perform(options("/api/v1/ping")
                        .header("Origin", "http://localhost:5173")
                        .header("Access-Control-Request-Method", "HEAD"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"))
                .andExpect(header().string("Access-Control-Allow-Methods", containsString("HEAD")));
    }

    @Test
    public void shouldExposeConfiguredHeadersOnActualRequest() throws Exception {
        mockMvc.perform(get("/api/v1/ping").header("Origin", "http://127.0.0.1:5173"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://127.0.0.1:5173"))
                .andExpect(header().string("Access-Control-Expose-Headers",
                        "X-Run-Id, X-Request-Id, X-Trace-Id, ETag, Content-Range, Accept-Ranges"));
    }

    @Configuration
    @EnableConfigurationProperties(CorsProperties.class)
    static class TestConfig { }
}
