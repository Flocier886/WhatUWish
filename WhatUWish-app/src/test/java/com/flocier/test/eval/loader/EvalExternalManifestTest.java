package com.flocier.test.eval.loader;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * 外部评测资产准入检查。它保证 manifest 可追溯、文件可校验、没有把凭据带进仓库。
 */
public class EvalExternalManifestTest {

    private static final Path MANIFEST = Paths.get("src/test/resources/evaluation/external/manifest.json");
    private static final Set<String> ALLOWED_STATUSES = Set.of(
            "active", "registered-not-run", "retired"
    );
    private static final Set<String> FORBIDDEN_KEYS = Set.of(
            "apikey", "api_key", "token", "password", "secret", "credential", "privatekey"
    );

    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    public void manifestHasRequiredFieldsAndUniqueIds() throws Exception {
        List<Map<String, Object>> assets = assets();
        assertFalse("manifest 至少应登记一个外部资产", assets.isEmpty());
        Set<String> ids = new HashSet<>();
        for (Map<String, Object> asset : assets) {
            String id = requireString(asset, "id");
            assertTrue("资产 id 重复: " + id, ids.add(id));
            requireString(asset, "title");
            requireString(asset, "kind");
            requireString(asset, "license");
            requireString(asset, "adaptation");
            requireString(asset, "owner");
            requireString(asset, "reviewDue");
            String status = requireString(asset, "status");
            assertTrue("未知资产状态: " + status, ALLOWED_STATUSES.contains(status));
            assertNoForbiddenKeys(asset, id);
        }
    }

    @Test
    public void activeAssetsDeclareVerifiableFiles() throws Exception {
        for (Map<String, Object> asset : assets()) {
            if (!"active".equals(asset.get("status"))) {
                continue;
            }
            Object files = asset.get("files");
            assertTrue("active 资产必须登记文件: " + asset.get("id"), files instanceof List<?>);
            List<?> list = (List<?>) files;
            assertFalse("active 资产文件列表不能为空: " + asset.get("id"), list.isEmpty());
            for (Object item : list) {
                assertTrue("文件条目必须是对象", item instanceof Map<?, ?>);
                Map<?, ?> file = (Map<?, ?>) item;
                String path = String.valueOf(file.get("path"));
                String sha256 = String.valueOf(file.get("sha256"));
                assertTrue("文件路径不能为空: " + asset.get("id"), !path.isBlank() && !"null".equals(path));
                assertTrue("sha256 必须是 64 位十六进制: " + path, sha256.matches("[0-9a-fA-F]{64}"));
            }
        }
    }

    @Test
    public void localAssetFilesMatchRecordedHashes() throws Exception {
        for (Map<String, Object> asset : assets()) {
            Object localPathValue = asset.get("localPath");
            if (localPathValue == null) {
                continue;
            }
            Path localPath = Paths.get(String.valueOf(localPathValue));
            if (!Files.isDirectory(localPath)) {
                continue;
            }
            Object files = asset.get("files");
            if (!(files instanceof List<?> list)) {
                continue;
            }
            for (Object item : list) {
                Map<?, ?> file = (Map<?, ?>) item;
                Path target = localPath.resolve(String.valueOf(file.get("path")));
                assertTrue("外部资产文件不存在: " + target, Files.isRegularFile(target));
                assertEquals("外部资产哈希漂移: " + target,
                        String.valueOf(file.get("sha256")).toLowerCase(Locale.ROOT),
                        sha256(target));
            }
        }
    }

    private List<Map<String, Object>> assets() throws IOException {
        assertTrue("外部资产 manifest 不存在: " + MANIFEST, Files.exists(MANIFEST));
        Map<?, ?> root = mapper.readValue(MANIFEST.toFile(), Map.class);
        assertEquals(1, ((Number) root.get("schemaVersion")).intValue());
        Object assets = root.get("assets");
        assertNotNull("manifest.assets 不能为空", assets);
        assertTrue("manifest.assets 必须是数组", assets instanceof List<?>);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> typed = (List<Map<String, Object>>) assets;
        return typed;
    }

    private String requireString(Map<String, Object> map, String key) {
        Object value = map.get(key);
        assertTrue("manifest 缺少字段 " + key + ": " + map.get("id"), value instanceof String);
        String text = (String) value;
        assertFalse("manifest 字段不能为空 " + key + ": " + map.get("id"), text.isBlank());
        return text;
    }

    private void assertNoForbiddenKeys(Object value, String assetId) {
        if (value instanceof Map<?, ?> map) {
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                String key = String.valueOf(entry.getKey()).toLowerCase(Locale.ROOT);
                assertFalse("manifest 不得包含凭据字段 " + entry.getKey() + ": " + assetId,
                        FORBIDDEN_KEYS.contains(key));
                assertNoForbiddenKeys(entry.getValue(), assetId);
            }
        } else if (value instanceof List<?> list) {
            for (Object item : list) {
                assertNoForbiddenKeys(item, assetId);
            }
        }
    }

    private String sha256(Path file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        return HexFormat.of().formatHex(digest.digest(Files.readAllBytes(file)));
    }
}
