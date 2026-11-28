package com.flocier.test.trigger;

import com.flocier.application.agent.browser.BrowserPairingView;
import com.flocier.application.agent.browser.BrowserRelayApplicationService;
import com.flocier.trigger.http.browser.BrowserPairingController;
import com.flocier.types.agent.config.BrowserRelayProperties;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

public class BrowserPairingControllerTest {
    private final BrowserRelayApplicationService service = mock(BrowserRelayApplicationService.class);
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        BrowserPairingView pairing = BrowserPairingView.builder()
                .token("token-1").code("123456")
                .relayUrl("ws://127.0.0.1:8091/api/v1/browser/relay")
                .expiresAt(123L).build();
        when(service.claim("123456")).thenReturn(pairing);
        when(service.createPairing(eq("user-a"), any())).thenReturn(pairing);
        browseAs("user-a");
        mockMvc = MockMvcBuilders.standaloneSetup(
                new BrowserPairingController(service, new BrowserRelayProperties())).build();
    }

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void shouldClaimFromWebApiAndPublishedExtensionPopupPath() throws Exception {
        for (String path : new String[] {"/api/v1/browser/claim", "/api/agent/browser/claim"}) {
            mockMvc.perform(post(path).contentType("application/json").content("{\"code\":\"123456\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.token").value("token-1"))
                    .andExpect(jsonPath("$.data.relayUrl").value("ws://127.0.0.1:8091/api/v1/browser/relay"));
        }
    }

    @Test
    public void pairingBindsAuthenticatedUserInsteadOfLocalOwner() throws Exception {
        mockMvc.perform(post("/api/v1/browser/pairing"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.token").value("token-1"));

        verify(service).createPairing(eq("user-a"), any());
    }

    private void browseAs(String userId) {
        UserRequestContext.bind(new AuthenticatedUser(userId, "auth-" + userId, UserRole.USER));
    }
}
