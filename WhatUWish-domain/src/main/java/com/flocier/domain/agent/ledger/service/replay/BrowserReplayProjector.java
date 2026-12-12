package com.flocier.domain.agent.ledger.service.replay;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.execution.ExecutionToolInvocation;
import com.flocier.domain.agent.ledger.model.replay.ToolReplayEntry;
import com.flocier.domain.agent.runtime.event.RuntimeEventToolPresentation;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * browser/agent_browser 回放投影：保留动作摘要、退出码、stdout/stderr 摘要与截图引用。
 *
 * <p>截图只保留 artifactId/name，不返回本地路径或 base64；旧 ledger 缺结构化 result 时
 * 回退默认投影。</p>
 */
@Component
public class BrowserReplayProjector implements ToolReplayProjector {

    private static final Set<String> TOOLS = Set.of("browser", "agent_browser");
    private static final int MAX_STREAM_CHARS = 4_000;
    private static final int MAX_COMMAND_CHARS = 2_000;

    private final DefaultToolReplayProjector fallback;

    public BrowserReplayProjector(DefaultToolReplayProjector fallback) {
        this.fallback = fallback;
    }

    @Override
    public boolean supports(String toolName) {
        return toolName != null && TOOLS.contains(toolName);
    }

    @Override
    public ToolReplayEntry project(ExecutionToolInvocation view, int sequence) {
        ToolInvocationLedgerEntity tool = view.getToolInvocation();
        Map<String, Object> result = ReplayEntrySupport.resultObject(tool);
        if (result == null) {
            return fallback.project(view, sequence);
        }
        Map<String, Object> controlled = controlled(tool, result);
        RuntimeEventToolPresentation.ToolResultView text = ReplayEntrySupport.controlledResult(controlled);
        if (text.text() == null) {
            return fallback.project(view, sequence);
        }
        return ReplayEntrySupport.entry(view, sequence, ReplayEntrySupport.resultSummary(tool),
                text.text(), text.truncated(), null);
    }

    private Map<String, Object> controlled(ToolInvocationLedgerEntity tool, Map<String, Object> result) {
        Map<String, Object> controlled = new LinkedHashMap<>();
        String command = command(tool.getRequestPayloadJson());
        if (command != null) {
            controlled.put("command", ReplayEntrySupport.clipped(command, MAX_COMMAND_CHARS));
        }
        for (String key : List.of("ok", "tool", "exit_code", "duration_ms", "timed_out", "truncated",
                "notice", "stdout_chars", "redacted", "screenshot_error")) {
            copy(result, controlled, key);
        }
        stream(result, controlled, "stdout");
        stream(result, controlled, "stderr");
        if (result.get("screenshot") instanceof Map<?, ?> screenshot) {
            Map<String, Object> reference = new LinkedHashMap<>();
            copy(screenshot, reference, "artifactId");
            copy(screenshot, reference, "name");
            if (!reference.isEmpty()) {
                controlled.put("screenshot", reference);
            }
        }
        return controlled;
    }

    private void stream(Map<String, Object> result, Map<String, Object> controlled, String key) {
        String value = ReplayEntrySupport.text(result.get(key));
        if (value != null) {
            controlled.put(key, ReplayEntrySupport.clipped(value, MAX_STREAM_CHARS));
        }
    }

    /** 动作摘要来自 argv；不包含 relay URL、CDP 地址或 secret。 */
    private String command(String requestPayloadJson) {
        if (!StringUtils.hasText(requestPayloadJson)) {
            return null;
        }
        try {
            JSONObject payload = JSON.parseObject(requestPayloadJson);
            Object arguments = payload == null ? null : payload.get("arguments");
            if (!(arguments instanceof Map<?, ?> map)) {
                return null;
            }
            List<String> argv = new ArrayList<>();
            if (map.get("args") instanceof List<?> items) {
                for (Object item : items) {
                    if (item != null) {
                        argv.add(String.valueOf(item));
                    }
                }
            }
            return argv.isEmpty() ? null : String.join(" ", argv);
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private static void copy(Map<?, ?> source, Map<String, Object> target, String key) {
        if (source != null && source.get(key) != null) {
            target.put(key, source.get(key));
        }
    }
}
