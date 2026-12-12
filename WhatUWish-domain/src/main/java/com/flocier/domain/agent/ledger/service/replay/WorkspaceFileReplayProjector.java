package com.flocier.domain.agent.ledger.service.replay;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.execution.ExecutionToolInvocation;
import com.flocier.domain.agent.ledger.model.replay.ToolReplayEntry;
import com.flocier.domain.agent.runtime.event.RuntimeEventToolPresentation;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * workspace_* 文件工具的结构化回放投影。
 *
 * <p>只从 ledger 已持久化的受控 result 复原字段，不读文件正文、不重跑工具；
 * diff/content 有独立上限，截断写 {@code diffTruncated}/{@code truncated}。
 * 旧 ledger 缺 result 或 JSON 损坏时回退默认投影。</p>
 */
@Component
public class WorkspaceFileReplayProjector implements ToolReplayProjector {

    private static final Set<String> TOOLS = Set.of(
            "workspace_edit", "workspace_write", "workspace_read", "workspace_list",
            "workspace_glob", "workspace_grep", "workspace_register");
    private static final int MAX_DIFF_CHARS = 12_000;
    private static final int MAX_CONTENT_CHARS = 12_000;
    private static final int MAX_MATCH_TEXT = 200;
    private static final int MAX_ROWS = 100;
    private static final int MAX_MATCH_ROWS = 50;

    private final DefaultToolReplayProjector fallback;

    public WorkspaceFileReplayProjector(DefaultToolReplayProjector fallback) {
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
        Map<String, Object> controlled = controlled(tool.getToolName(), result);
        RuntimeEventToolPresentation.ToolResultView text = ReplayEntrySupport.controlledResult(controlled);
        if (text.text() == null) {
            return fallback.project(view, sequence);
        }
        // 通用脱敏会把长十六进制串当作 Artifact ID；文件哈希是 S1 的审计事实，必须保留。
        String toolResult = restoreFileHashes(text.text(), controlled);
        return ReplayEntrySupport.entry(view, sequence, ReplayEntrySupport.resultSummary(tool),
                toolResult, text.truncated(), null);
    }

    private Map<String, Object> controlled(String toolName, Map<String, Object> result) {
        Map<String, Object> controlled = new LinkedHashMap<>();
        if (toolName == null) {
            return controlled;
        }
        switch (toolName) {
            case "workspace_read" -> read(result, controlled);
            case "workspace_list" -> list(result, controlled);
            case "workspace_glob" -> glob(result, controlled);
            case "workspace_grep" -> grep(result, controlled);
            case "workspace_write", "workspace_edit" -> writeOrEdit(result, controlled);
            case "workspace_register" -> register(result, controlled);
            default -> { }
        }
        return controlled;
    }

    private void read(Map<String, Object> result, Map<String, Object> controlled) {
        putPath(result, controlled);
        copy(result, controlled, "startLine");
        copy(result, controlled, "lineCount");
        copy(result, controlled, "nextLine");
        copy(result, controlled, "unchanged");
        copy(result, controlled, "truncated");
        copy(result, controlled, "message");
        String content = ReplayEntrySupport.text(result.get("content"));
        if (content != null) {
            boolean clamped = content.length() > MAX_CONTENT_CHARS;
            controlled.put("content", ReplayEntrySupport.clipped(content, MAX_CONTENT_CHARS));
            if (clamped) {
                controlled.put("truncated", true);
            }
        }
    }

    private void list(Map<String, Object> result, Map<String, Object> controlled) {
        putPath(result, controlled);
        List<Map<String, Object>> entries = new ArrayList<>();
        boolean truncated = Boolean.TRUE.equals(result.get("truncated"));
        if (result.get("entries") instanceof List<?> rows) {
            for (Object item : rows) {
                if (entries.size() >= MAX_ROWS) {
                    truncated = true;
                    break;
                }
                if (!(item instanceof Map<?, ?> row)) {
                    continue;
                }
                Map<String, Object> entry = new LinkedHashMap<>();
                put(entry, "path", safePath(row.get("path")));
                copy(row, entry, "type");
                copy(row, entry, "bytes");
                entries.add(entry);
            }
        }
        controlled.put("entries", List.copyOf(entries));
        controlled.put("truncated", truncated);
    }

    private void glob(Map<String, Object> result, Map<String, Object> controlled) {
        putPath(result, controlled);
        copy(result, controlled, "pattern");
        List<String> files = new ArrayList<>();
        boolean truncated = Boolean.TRUE.equals(result.get("truncated"));
        if (result.get("files") instanceof List<?> items) {
            for (Object item : items) {
                if (files.size() >= MAX_ROWS) {
                    truncated = true;
                    break;
                }
                String file = safePath(item);
                if (file != null) {
                    files.add(file);
                }
            }
        }
        controlled.put("files", List.copyOf(files));
        controlled.put("truncated", truncated);
    }

    private void grep(Map<String, Object> result, Map<String, Object> controlled) {
        putPath(result, controlled);
        copy(result, controlled, "pattern");
        copy(result, controlled, "skippedFiles");
        List<Map<String, Object>> matches = new ArrayList<>();
        boolean truncated = Boolean.TRUE.equals(result.get("truncated"));
        if (result.get("matches") instanceof List<?> items) {
            for (Object item : items) {
                if (matches.size() >= MAX_MATCH_ROWS) {
                    truncated = true;
                    break;
                }
                if (!(item instanceof Map<?, ?> match)) {
                    continue;
                }
                Map<String, Object> row = new LinkedHashMap<>();
                put(row, "path", safePath(match.get("path")));
                copy(match, row, "line");
                String text = ReplayEntrySupport.text(match.get("text"));
                if (text != null) {
                    row.put("text", ReplayEntrySupport.clipped(text, MAX_MATCH_TEXT));
                }
                matches.add(row);
            }
        }
        controlled.put("matches", List.copyOf(matches));
        controlled.put("truncated", truncated);
    }

    private void writeOrEdit(Map<String, Object> result, Map<String, Object> controlled) {
        putPath(result, controlled);
        for (String key : List.of("bytes", "registered", "next", "changeType", "newHash", "oldHash",
                "charsBefore", "charsAfter", "replacements", "addedLines", "removedLines", "diffUnavailable")) {
            copy(result, controlled, key);
        }
        if (result.get("contentSummary") instanceof Map<?, ?> summary) {
            Map<String, Object> content = new LinkedHashMap<>();
            copy(summary, content, "bytes");
            copy(summary, content, "chars");
            copy(summary, content, "lines");
            controlled.put("contentSummary", content);
        }
        String diff = ReplayEntrySupport.text(result.get("diff"));
        if (diff != null) {
            boolean clamped = diff.length() > MAX_DIFF_CHARS || Boolean.TRUE.equals(result.get("diffTruncated"));
            controlled.put("diff", ReplayEntrySupport.clipped(diff, MAX_DIFF_CHARS));
            controlled.put("diffTruncated", clamped);
        } else if (result.get("diffTruncated") != null) {
            copy(result, controlled, "diffTruncated");
        }
    }

    private void register(Map<String, Object> result, Map<String, Object> controlled) {
        putPath(result, controlled);
        for (String key : List.of("artifactId", "name", "bytes", "created", "updated", "reason", "registered")) {
            copy(result, controlled, key);
        }
    }

    private void putPath(Map<String, Object> result, Map<String, Object> controlled) {
        put(controlled, "path", safePath(result.get("path")));
    }

    /**
     * 只保留工作区相对路径。绝对路径（盘符或 POSIX 根）只展示 basename，
     * 不再拼出带 OS 用户名/本地目录的伪相对路径。
     */
    private static String safePath(Object raw) {
        String value = ReplayEntrySupport.text(raw);
        if (value == null || value.isBlank()) {
            return null;
        }
        String normalized = value.replace('\\', '/');
        if (normalized.matches("^[A-Za-z]:/.*") || normalized.startsWith("/")) {
            return ReplayEntrySupport.basename(normalized);
        }
        return normalized.startsWith("./") ? normalized.substring(2) : normalized;
    }

    private String restoreFileHashes(String text, Map<String, Object> controlled) {
        Object oldHash = controlled.get("oldHash");
        Object newHash = controlled.get("newHash");
        if (oldHash == null && newHash == null) {
            return text;
        }
        try {
            JSONObject json = JSON.parseObject(text);
            if (json == null) {
                return text;
            }
            if (oldHash != null) {
                json.put("oldHash", oldHash);
            }
            if (newHash != null) {
                json.put("newHash", newHash);
            }
            return json.toJSONString();
        } catch (RuntimeException malformedOrTruncated) {
            return text;
        }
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
