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

/**
 * host_cli 回放投影：保留 command/exitCode/stdout/stderr 摘要与生成文件，
 * 不暴露工作目录、环境变量或绝对路径。旧 ledger 缺 result 时回退默认投影。
 */
@Component
public class HostCliReplayProjector implements ToolReplayProjector {

    public static final String TOOL_NAME = "host_cli";
    private static final int MAX_STREAM_CHARS = 4_000;
    private static final int MAX_COMMAND_CHARS = 2_000;

    private final DefaultToolReplayProjector fallback;

    public HostCliReplayProjector(DefaultToolReplayProjector fallback) {
        this.fallback = fallback;
    }

    @Override
    public boolean supports(String toolName) {
        return TOOL_NAME.equals(toolName);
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
        for (String key : List.of("ok", "tool", "exit_code", "duration_ms", "timed_out", "truncated")) {
            copy(result, controlled, key);
        }
        stream(result, controlled, "stdout");
        stream(result, controlled, "stderr");
        List<Map<String, Object>> artifacts = new ArrayList<>();
        if (result.get("artifacts") instanceof List<?> items) {
            for (Object item : items) {
                if (!(item instanceof Map<?, ?> artifact)) {
                    continue;
                }
                Map<String, Object> row = new LinkedHashMap<>();
                put(row, "path", relativePath(artifact.get("path")));
                for (String key : List.of("artifactId", "name", "bytes", "registered")) {
                    copy(artifact, row, key);
                }
                if (!row.isEmpty()) {
                    artifacts.add(row);
                }
            }
        }
        if (!artifacts.isEmpty()) {
            controlled.put("artifacts", List.copyOf(artifacts));
        }
        return controlled;
    }

    private void stream(Map<String, Object> result, Map<String, Object> controlled, String key) {
        String value = ReplayEntrySupport.text(result.get(key));
        if (value != null) {
            controlled.put(key, ReplayEntrySupport.clipped(value, MAX_STREAM_CHARS));
        }
    }

    /** 从请求参数复原可读命令；不包含 cwd/env，仅展示 argv 摘要。 */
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
            String program = ReplayEntrySupport.text(map.get("tool"));
            List<String> argv = new ArrayList<>();
            if (map.get("args") instanceof List<?> items) {
                for (Object item : items) {
                    if (item != null) {
                        argv.add(String.valueOf(item));
                    }
                }
            }
            if (program == null && argv.isEmpty()) {
                return null;
            }
            StringBuilder command = new StringBuilder(program == null ? "" : program);
            if (!argv.isEmpty()) {
                if (!command.isEmpty()) {
                    command.append(' ');
                }
                command.append(String.join(" ", argv));
            }
            return command.toString();
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    /**
     * 绝对路径只展示 basename，不保留 OS 用户名/本地目录；相对路径原样保留。
     */
    private static String relativePath(Object raw) {
        String value = ReplayEntrySupport.text(raw);
        if (value == null || value.isBlank()) {
            return null;
        }
        String normalized = value.replace('\\', '/');
        if (normalized.matches("^[A-Za-z]:/.*") || normalized.startsWith("/")) {
            return ReplayEntrySupport.basename(normalized);
        }
        return normalized;
    }

    private static void put(Map<String, Object> target, String key, Object value) {
        if (value != null) {
            target.put(key, value);
        }
    }

    private static void copy(Map<?, ?> source, Map<String, Object> target, String key) {
        if (source != null && source.get(key) != null) {
            target.put(key, source.get(key));
        }
    }
}
