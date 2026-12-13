package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.runtime.event.RuntimeEventToolPresentation;
import org.junit.Assert;
import org.junit.Test;

import java.util.LinkedHashMap;
import java.util.Map;

public class RuntimeEventToolPresentationTest {

    private static final String SHA256_OLD = "0123456789abcdef".repeat(4);
    private static final String SHA256_NEW = "fedcba9876543210".repeat(4);
    private static final String UUID_VALUE = "123e4567-e89b-12d3-a456-426614174000";
    private static final String LEGACY_32 = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
    private static final String LEGACY_24 = "deadbeefcafebabe00112233";
    private static final String LEGACY_63 = "a".repeat(63);

    @Test
    public void shouldHideArtifactReadLocatorAndBodyFromPublicRuntimeProjection() {
        String arguments = "{\"artifactId\":\"artifact-1\",\"storageType\":\"s3_object_storage\","
                + "\"storageKey\":\"v1/artifacts/artifact-1/content\"}";
        String observation = "storageType: s3_object_storage\nstorageKey: v1/artifacts/artifact-1/content"
                + "\nINTERNAL_ARTIFACT_BODY";

        String publicArguments = RuntimeEventToolPresentation.arguments("artifact_read", arguments);
        String publicObservation = RuntimeEventToolPresentation.observation(
                "artifact_read", "SUCCEEDED", observation);

        Assert.assertEquals("Artifact 的内部读取定位参数不在运行展示中提供。", publicArguments);
        Assert.assertEquals("Agent 已分段读取既有 Artifact；正文仅用于当前运行决策，不在运行记录中展示。", publicObservation);
        assertNoInternalLocator(publicArguments + publicObservation);
        Assert.assertFalse(publicObservation.contains("INTERNAL_ARTIFACT_BODY"));
    }

    @Test
    public void shouldProjectArtifactReadFailureAsFailureWithoutBodyOrLocator() {
        String failure = "产物读取失败：指定的产物别名不存在或不属于当前运行。";

        String projected = RuntimeEventToolPresentation.observation(
                "artifact_read", "FAILED", failure);

        Assert.assertTrue(projected.contains("产物读取未成功"));
        Assert.assertFalse(projected.contains("已分段读取"));
        Assert.assertFalse(projected.contains("指定的产物别名不存在"));
        assertNoInternalLocator(projected);
    }

    @Test
    public void shouldNotTreatSkippedArtifactReadAsSuccess() {
        String projected = RuntimeEventToolPresentation.observation(
                "artifact_read", "SKIPPED", "正文");

        Assert.assertFalse(projected.contains("已分段读取"));
        Assert.assertTrue(projected.contains("产物读取未成功"));
    }

    @Test
    public void shouldRedactStorageTypeFromOtherToolPresentation() {
        String projected = RuntimeEventToolPresentation.observation(
                "generic_tool", "SUCCEEDED", "storage_type: s3_object_storage\n用户可见摘要"
        );

        Assert.assertEquals("用户可见摘要", projected);
        assertNoInternalLocator(projected);
    }

    @Test
    public void shouldPreserveSha256HashFieldsInToolResult() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("path", "outputs/report.md");
        result.put("oldHash", SHA256_OLD);
        result.put("newHash", SHA256_NEW);

        String text = RuntimeEventToolPresentation.toolResult(result).text();

        Assert.assertNotNull(text);
        Assert.assertTrue(text.contains("\"oldHash\":\"" + SHA256_OLD + "\""));
        Assert.assertTrue(text.contains("\"newHash\":\"" + SHA256_NEW + "\""));
        Assert.assertFalse("SHA-256 不得被投影为产物占位符", text.contains("[产物]"));
    }

    @Test
    public void shouldPreserveSha256FromLedgerLiveProjection() {
        String payload = "{\"result\":{\"path\":\"outputs/report.md\","
                + "\"oldHash\":\"" + SHA256_OLD + "\",\"newHash\":\"" + SHA256_NEW + "\"}}";

        String text = RuntimeEventToolPresentation.toolResultFromLedger(payload).text();

        Assert.assertNotNull(text);
        Assert.assertTrue(text.contains(SHA256_OLD));
        Assert.assertTrue(text.contains(SHA256_NEW));
        Assert.assertFalse(text.contains("[产物]"));
    }

    @Test
    public void shouldRedactUuidAndLegacyHexButKeepBareSha256() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("digest", SHA256_OLD);
        result.put("artifactId", UUID_VALUE);
        result.put("legacy32", LEGACY_32);
        result.put("legacy24", LEGACY_24);
        result.put("legacy63", LEGACY_63);

        String text = RuntimeEventToolPresentation.toolResult(result).text();

        Assert.assertNotNull(text);
        Assert.assertTrue("64 位 SHA-256 属于内容事实，必须保留", text.contains(SHA256_OLD));
        Assert.assertFalse("UUID 仍按产物脱敏", text.contains(UUID_VALUE));
        Assert.assertFalse("32 位 legacy ID 仍按产物脱敏", text.contains(LEGACY_32));
        Assert.assertFalse("24 位 legacy ID 仍按产物脱敏", text.contains(LEGACY_24));
        Assert.assertFalse("63 位 legacy ID 仍按产物脱敏", text.contains(LEGACY_63));
        Assert.assertEquals(4, countOccurrences(text, "[产物]"));
    }

    @Test
    public void shouldKeepHashFieldValuesEvenWhenShorterThanSha256() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("hash", LEGACY_32);
        result.put("artifactId", UUID_VALUE);

        String text = RuntimeEventToolPresentation.toolResult(result).text();

        Assert.assertNotNull(text);
        Assert.assertTrue("hash 字段值不得被误判为内部产物 ID", text.contains(LEGACY_32));
        Assert.assertFalse(text.contains(UUID_VALUE));
        Assert.assertTrue(text.contains("[产物]"));
    }

    private static int countOccurrences(String text, String token) {
        int count = 0;
        for (int index = text.indexOf(token); index >= 0; index = text.indexOf(token, index + token.length())) {
            count++;
        }
        return count;
    }

    private static void assertNoInternalLocator(String value) {
        Assert.assertFalse(value.contains("storageType"));
        Assert.assertFalse(value.contains("storage_type"));
        Assert.assertFalse(value.contains("storageKey"));
        Assert.assertFalse(value.contains("v1/artifacts/"));
        Assert.assertFalse(value.contains("s3_object_storage"));
    }
}
