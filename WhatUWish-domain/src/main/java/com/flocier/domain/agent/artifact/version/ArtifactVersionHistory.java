package com.flocier.domain.agent.artifact.version;

import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.artifact.view.ArtifactVersionView;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import org.apache.commons.lang3.StringUtils;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * T-20261212-145：把 {@code ext.supersededVersions} 提升为受控版本读模型。
 *
 * <p>历史快照形状与 {@code ArtifactLifecycleService} 写入的一致：
 * {@code fileHash/storageKey/fileSize/toolCallId/sourceName/updatedAt/versionNo}。
 * {@code sourceName} 是已可展示的安全来源工具名，绝不放 {@code storageKey} 或路径。</p>
 *
 * <p>版本句柄只由 <b>持久化单调版本号 + fileHash 前 12 位</b> 派生：
 * 历史版本 {@code ver-<versionNo>-<hash12>}，当前版本 {@code ver-cur-<hash12>}。
 * 旧数据没有 {@code versionNo} 时按 1 基序号回退，保持既有句柄兼容；
 * 一旦写入/恢复会回填 {@code versionNo} 并把 {@code currentVersionNo} 推进到下一个号，
 * 因此 cap 淘汰最旧历史后其余版本句柄不漂移。
 * 句柄与存储定位完全解耦，绝不返回 {@code storageKey}。解析句柄时同时校验版本号与 hash，
 * 任一不匹配即拒绝，绝不把别的版本内容当作目标版本返回。</p>
 */
public final class ArtifactVersionHistory {

    public static final String SUPERSEDED_VERSIONS_KEY = "supersededVersions";
    public static final String VERSION_NO_KEY = "versionNo";
    public static final String CURRENT_VERSION_NO_KEY = "currentVersionNo";
    public static final int MAX_SUPERSEDED_VERSIONS = 5;

    private static final int HASH_PREFIX_LENGTH = 12;
    private static final String CURRENT_PREFIX = "ver-cur-";
    private static final Pattern INDEXED_VERSION = Pattern.compile("^ver-(\\d+)-([0-9A-Za-z]+)$");

    private final List<Entry> historical;
    private final Entry current;

    private ArtifactVersionHistory(List<Entry> historical, Entry current) {
        this.historical = List.copyOf(historical);
        this.current = current;
    }

    public static ArtifactVersionHistory from(ArtifactLedgerEntity artifact) {
        if (artifact == null) {
            return new ArtifactVersionHistory(List.of(), null);
        }
        List<Map<String, Object>> snapshots = snapshotsOf(artifact.getExt());
        int currentNo = currentVersionNo(artifact.getExt(), snapshots);
        List<Entry> historical = new ArrayList<>();
        for (Map<String, Object> snapshot : snapshots) {
            String fileHash = stringValue(snapshot.get("fileHash"));
            String shortHash = shortHash(fileHash);
            if (shortHash == null) {
                // 没有 hash 的快照无法形成可校验句柄；跳过而不是伪造版本 ID。
                continue;
            }
            int versionNo = positiveInt(snapshot.get(VERSION_NO_KEY));
            if (versionNo <= 0) {
                versionNo = historical.size() + 1;
            }
            historical.add(new Entry("ver-" + versionNo + "-" + shortHash, versionNo, fileHash,
                    stringValue(snapshot.get("storageKey")), longValue(snapshot.get("fileSize")),
                    stringValue(snapshot.get("updatedAt")), stringValue(snapshot.get("toolCallId")),
                    StringUtils.trimToNull(stringValue(snapshot.get("sourceName"))), false));
        }
        Entry current = null;
        String currentShortHash = shortHash(artifact.getFileHash());
        if (currentShortHash != null) {
            current = new Entry(CURRENT_PREFIX + currentShortHash, currentNo, artifact.getFileHash(),
                    artifact.getStorageKey(), ledgerSize(artifact), iso(artifact.getUpdatedAt(), artifact.getCreatedAt()),
                    artifact.getToolCallId(), StringUtils.trimToNull(artifact.getSourceName()), true);
        }
        return new ArtifactVersionHistory(historical, current);
    }

    /** 含当前版本的总数；当前 hash 不可识别时按单版本处理，绝不失败。 */
    public int versionCount() {
        return current == null ? 1 : historical.size() + 1;
    }

    public String currentVersionId() {
        return current == null ? null : current.getVersionId();
    }

    /** 最旧→最新、当前最后；当前版本不可识别时返回 null（契约允许省略 versions）。 */
    public List<ArtifactVersionView> versions() {
        if (current == null) {
            return null;
        }
        List<ArtifactVersionView> views = new ArrayList<>(historical.size() + 1);
        for (Entry entry : historical) {
            views.add(entry.toView());
        }
        views.add(current.toView());
        return views;
    }

    /** 解析客户端版本句柄；同时校验序号与 hash。 */
    public Resolution resolve(String versionId) {
        if (StringUtils.isBlank(versionId)) {
            return Resolution.notFound();
        }
        String candidate = versionId.trim();
        if (candidate.startsWith(CURRENT_PREFIX)) {
            if (current == null) {
                return Resolution.notFound();
            }
            String requested = shortHash(candidate.substring(CURRENT_PREFIX.length()));
            if (requested == null) {
                return Resolution.notFound();
            }
            return requested.equals(shortHash(current.getFileHash()))
                    ? Resolution.ok(current) : Resolution.stale();
        }
        Matcher matcher = INDEXED_VERSION.matcher(candidate);
        if (!matcher.matches()) {
            return Resolution.notFound();
        }
        int index;
        try {
            index = Integer.parseInt(matcher.group(1));
        } catch (NumberFormatException ignored) {
            return Resolution.notFound();
        }
        String requested = shortHash(matcher.group(2));
        if (requested == null) {
            return Resolution.notFound();
        }
        for (Entry entry : historical) {
            if (entry.getIndex() == index) {
                return requested.equals(shortHash(entry.getFileHash()))
                        ? Resolution.ok(entry) : Resolution.stale();
            }
        }
        if (current != null && index == current.getIndex()) {
            return requested.equals(shortHash(current.getFileHash()))
                    ? Resolution.ok(current) : Resolution.stale();
        }
        return Resolution.notFound();
    }

    /**
     * 与 {@code ArtifactLifecycleService#versionSnapshot} 保持同一快照形状。
     * 写入当前版本的持久化 {@code versionNo}，并附带已可展示的安全 {@code sourceName}。
     */
    public static Map<String, Object> snapshotOf(ArtifactLedgerEntity entity) {
        Map<String, Object> snapshot = new LinkedHashMap<>();
        List<Map<String, Object>> existing = snapshotsOf(entity == null ? null : entity.getExt());
        snapshot.put("fileHash", entity == null ? null : entity.getFileHash());
        snapshot.put("storageKey", entity == null ? null : entity.getStorageKey());
        snapshot.put("fileSize", entity == null ? null : ledgerSize(entity));
        snapshot.put("toolCallId", entity == null ? null : entity.getToolCallId());
        snapshot.put("sourceName", entity == null ? null : StringUtils.trimToNull(entity.getSourceName()));
        snapshot.put("updatedAt", entity == null || entity.getUpdatedAt() == null
                ? null : entity.getUpdatedAt().toString());
        snapshot.put(VERSION_NO_KEY, currentVersionNo(entity == null ? null : entity.getExt(), existing));
        return snapshot;
    }

    /** 解析 ext 中的历史快照，保持最旧→最新；兼容 JSONArray 与普通 List，并补齐有效 versionNo。 */
    public static List<Map<String, Object>> snapshotsOf(Map<String, Object> ext) {
        List<Map<String, Object>> snapshots = new ArrayList<>();
        if (ext == null) {
            return snapshots;
        }
        Object raw = ext.get(SUPERSEDED_VERSIONS_KEY);
        if (raw instanceof JSONArray array) {
            for (Object item : array) {
                if (item instanceof JSONObject object) {
                    snapshots.add(new LinkedHashMap<>(object));
                } else if (item instanceof Map<?, ?> map) {
                    snapshots.add(copyMap(map));
                }
            }
        } else if (raw instanceof List<?> list) {
            for (Object item : list) {
                if (item instanceof Map<?, ?> map) {
                    snapshots.add(copyMap(map));
                }
            }
        }
        while (snapshots.size() > MAX_SUPERSEDED_VERSIONS) {
            snapshots.remove(0);
        }
        int lastNo = 0;
        for (Map<String, Object> snapshot : snapshots) {
            int explicit = positiveInt(snapshot.get(VERSION_NO_KEY));
            int no = explicit > lastNo ? explicit : lastNo + 1;
            snapshot.put(VERSION_NO_KEY, no);
            lastNo = no;
        }
        return snapshots;
    }

    /**
     * 把一条快照追加到 ext（回填并保留 versionNo，最多 5 条），同时推进
     * {@code currentVersionNo} 为下一个单调号；返回包含其他 ext 字段的副本。
     */
    public static Map<String, Object> appendVersion(Map<String, Object> ext, Map<String, Object> snapshot) {
        Map<String, Object> result = ext == null ? new LinkedHashMap<>() : new LinkedHashMap<>(ext);
        List<Map<String, Object>> versions = snapshotsOf(ext);
        if (snapshot != null) {
            Map<String, Object> copy = new LinkedHashMap<>(snapshot);
            int maxHistorical = versions.isEmpty()
                    ? 0 : positiveInt(versions.get(versions.size() - 1).get(VERSION_NO_KEY));
            int explicit = positiveInt(copy.get(VERSION_NO_KEY));
            int versionNo = explicit > maxHistorical ? explicit : maxHistorical + 1;
            copy.put(VERSION_NO_KEY, versionNo);
            versions.add(copy);
        }
        while (versions.size() > MAX_SUPERSEDED_VERSIONS) {
            versions.remove(0);
        }
        int maxNo = 0;
        for (Map<String, Object> version : versions) {
            int no = positiveInt(version.get(VERSION_NO_KEY));
            if (no > maxNo) {
                maxNo = no;
            }
        }
        int existingCurrentNo = ext == null ? 0 : positiveInt(ext.get(CURRENT_VERSION_NO_KEY));
        result.put(SUPERSEDED_VERSIONS_KEY, versions);
        result.put(CURRENT_VERSION_NO_KEY, Math.max(maxNo, existingCurrentNo) + 1);
        return result;
    }

    /** 当前版本的稳定版本号；旧数据没有 versionNo 时按历史最大号 + 1 回退。 */
    static int currentVersionNo(Map<String, Object> ext, List<Map<String, Object>> normalizedSnapshots) {
        int persisted = ext == null ? 0 : positiveInt(ext.get(CURRENT_VERSION_NO_KEY));
        int maxHistorical = 0;
        if (normalizedSnapshots != null) {
            for (Map<String, Object> snapshot : normalizedSnapshots) {
                int no = positiveInt(snapshot.get(VERSION_NO_KEY));
                if (no > maxHistorical) {
                    maxHistorical = no;
                }
            }
        }
        if (persisted > maxHistorical) {
            return persisted;
        }
        return maxHistorical + 1;
    }

    /** 追加一条快照并从最旧淘汰，保持最多 5 条。 */
    public static List<Map<String, Object>> appendBounded(List<Map<String, Object>> snapshots,
                                                          Map<String, Object> snapshot) {
        List<Map<String, Object>> result = new ArrayList<>();
        if (snapshots != null) {
            for (Map<String, Object> item : snapshots) {
                result.add(item == null ? new LinkedHashMap<>() : new LinkedHashMap<>(item));
            }
        }
        if (snapshot != null) {
            result.add(new LinkedHashMap<>(snapshot));
        }
        while (result.size() > MAX_SUPERSEDED_VERSIONS) {
            result.remove(0);
        }
        return result;
    }

    private static int positiveInt(Object value) {
        Long parsed = longValue(value);
        if (parsed == null || parsed <= 0 || parsed > Integer.MAX_VALUE) {
            return 0;
        }
        return parsed.intValue();
    }

    private static Map<String, Object> copyMap(Map<?, ?> map) {
        Map<String, Object> copy = new LinkedHashMap<>();
        map.forEach((key, value) -> copy.put(String.valueOf(key), value));
        return copy;
    }

    private static Long ledgerSize(ArtifactLedgerEntity entity) {
        return entity.getFileSize() == null ? entity.getSize() : entity.getFileSize();
    }

    private static String iso(java.time.Instant preferred, java.time.Instant fallback) {
        java.time.Instant value = preferred == null ? fallback : preferred;
        return value == null ? null : value.toString();
    }

    static String shortHash(String hash) {
        if (StringUtils.isBlank(hash)) {
            return null;
        }
        String normalized = hash.trim().replaceAll("[^A-Za-z0-9]", "").toLowerCase(Locale.ROOT);
        if (normalized.isEmpty()) {
            return null;
        }
        return normalized.length() <= HASH_PREFIX_LENGTH
                ? normalized : normalized.substring(0, HASH_PREFIX_LENGTH);
    }

    private static String stringValue(Object value) {
        if (value == null) {
            return null;
        }
        String text = String.valueOf(value).trim();
        return text.isEmpty() ? null : text;
    }

    private static Long longValue(Object value) {
        if (value instanceof Number number) {
            return number.longValue();
        }
        if (value == null || StringUtils.isBlank(String.valueOf(value))) {
            return null;
        }
        try {
            return Long.valueOf(String.valueOf(value).trim());
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    public static final class Entry {
        private final String versionId;
        private final int index;
        private final String fileHash;
        private final String storageKey;
        private final Long size;
        private final String createdAt;
        private final String toolCallId;
        private final String sourceToolName;
        private final boolean current;

        private Entry(String versionId, int index, String fileHash, String storageKey, Long size,
                      String createdAt, String toolCallId, String sourceToolName, boolean current) {
            this.versionId = versionId;
            this.index = index;
            this.fileHash = fileHash;
            this.storageKey = storageKey;
            this.size = size;
            this.createdAt = createdAt;
            this.toolCallId = toolCallId;
            this.sourceToolName = sourceToolName;
            this.current = current;
        }

        public String getVersionId() {
            return versionId;
        }

        public int getIndex() {
            return index;
        }

        public String getFileHash() {
            return fileHash;
        }

        /** 仅供服务端定位历史对象；绝不进入视图/事件/日志。 */
        public String getStorageKey() {
            return storageKey;
        }

        public Long getSize() {
            return size;
        }

        public String getCreatedAt() {
            return createdAt;
        }

        public String getToolCallId() {
            return toolCallId;
        }

        public String getSourceToolName() {
            return sourceToolName;
        }

        public boolean isCurrent() {
            return current;
        }

        public ArtifactVersionView toView() {
            return ArtifactVersionView.builder()
                    .versionId(versionId)
                    .index(index)
                    .createdAt(createdAt)
                    .size(size)
                    .sourceToolName(sourceToolName)
                    .current(current)
                    .build();
        }
    }

    public enum Status {
        OK,
        NOT_FOUND,
        STALE
    }

    public static final class Resolution {
        private final Status status;
        private final Entry entry;

        private Resolution(Status status, Entry entry) {
            this.status = status;
            this.entry = entry;
        }

        static Resolution ok(Entry entry) {
            return new Resolution(Status.OK, entry);
        }

        static Resolution notFound() {
            return new Resolution(Status.NOT_FOUND, null);
        }

        static Resolution stale() {
            return new Resolution(Status.STALE, null);
        }

        public Status getStatus() {
            return status;
        }

        public Entry getEntry() {
            return entry;
        }
    }
}
