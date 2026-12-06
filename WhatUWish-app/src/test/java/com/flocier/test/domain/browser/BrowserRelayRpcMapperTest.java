package com.flocier.test.domain.browser;

import com.flocier.domain.agent.browser.model.BrowserCommand;
import com.flocier.trigger.http.browser.BrowserRelayRpcMapper;
import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.*;

/** A9：OpenCLI 内部 RPC JSON 信封到类型化命令的映射。 */
public class BrowserRelayRpcMapperTest {

    private final BrowserRelayRpcMapper mapper = new BrowserRelayRpcMapper();

    @Test
    public void readsUserIdAndKeepsDeadline() {
        BrowserRelayRpcMapper.ParseResult parsed = mapper.read(
                "{\"id\":\"rpc-1\",\"userId\":\"user-a\",\"action\":\"navigate\",\"url\":\"https://example.com\",\"deadlineAt\":123456789}");

        assertTrue(parsed.valid());
        BrowserCommand command = parsed.command();
        assertEquals("rpc-1", command.rpcId());
        assertEquals("user-a", command.userId());
        assertEquals("navigate", command.action().value());
        assertEquals("https://example.com", command.parameters().get("url"));
        assertEquals(Long.valueOf(123456789L), command.deadlineAt());
    }

    @Test
    public void acceptsVisitorIdAlias() {
        BrowserRelayRpcMapper.ParseResult parsed = mapper.read(
                "{\"id\":\"rpc-2\",\"visitorId\":\"visitor-a\",\"action\":\"tabs\"}");

        assertTrue(parsed.valid());
        assertEquals("visitor-a", parsed.command().userId());
    }

    @Test
    public void rejectsInvalidJsonAndMissingIdentity() {
        BrowserRelayRpcMapper.ParseResult invalidJson = mapper.read("{not json");
        assertFalse(invalidJson.valid());
        assertEquals("invalid JSON body", invalidJson.error());

        BrowserRelayRpcMapper.ParseResult missingUser = mapper.read("{\"id\":\"rpc-3\",\"action\":\"tabs\"}");
        assertFalse(missingUser.valid());
        assertEquals("userId and action are required", missingUser.error());

        BrowserRelayRpcMapper.ParseResult missingAction = mapper.read("{\"id\":\"rpc-4\",\"userId\":\"user-a\"}");
        assertFalse(missingAction.valid());
        assertEquals("userId and action are required", missingAction.error());
    }

    @Test
    public void stripsEnvelopeFieldsFromParameters() {
        BrowserRelayRpcMapper.ParseResult parsed = mapper.read(
                "{\"id\":\"rpc-5\",\"userId\":\"user-a\",\"visitorId\":\"visitor-a\",\"action\":\"tabs\",\"op\":\"list\",\"deadlineAt\":10}");

        assertTrue(parsed.valid());
        Map<String, Object> parameters = parsed.command().parameters();
        assertFalse(parameters.containsKey("id"));
        assertFalse(parameters.containsKey("userId"));
        assertFalse(parameters.containsKey("visitorId"));
        assertFalse(parameters.containsKey("action"));
        assertFalse(parameters.containsKey("deadlineAt"));
        assertEquals("list", parameters.get("op"));
    }

    @Test
    public void responseKeepsIdAndErrorContract() {
        Map<String, Object> response = mapper.response("rpc-6",
                com.flocier.domain.agent.browser.model.BrowserCommandResult.success("rpc-6", Map.of("ok", true)));
        assertEquals("rpc-6", response.get("id"));
        assertEquals(true, response.get("ok"));

        Map<String, Object> invalid = mapper.invalidResponse(
                BrowserRelayRpcMapper.ParseResult.invalid("rpc-7", "bad body"));
        assertEquals("rpc-7", invalid.get("id"));
        assertEquals(false, invalid.get("ok"));
        assertEquals("invalid_body", invalid.get("errorCode"));
    }
}
