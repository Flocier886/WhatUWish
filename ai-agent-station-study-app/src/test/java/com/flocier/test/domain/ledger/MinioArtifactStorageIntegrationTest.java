package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactStorageType;
import com.flocier.infrastructure.artifact.ArtifactS3Configuration;
import com.flocier.infrastructure.artifact.ArtifactS3Properties;
import com.flocier.infrastructure.artifact.S3ArtifactContentStoreBackend;
import org.junit.Assume;
import org.junit.Test;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class MinioArtifactStorageIntegrationTest {

    @Test
    public void shouldPutHeadGetAndCloseAgainstExplicitMinioEnvironment() throws Exception {
        Assume.assumeTrue("true".equalsIgnoreCase(System.getenv("AI_AGENT_ARTIFACT_S3_INTEGRATION")));
        String endpoint = required("AI_AGENT_ARTIFACT_S3_ENDPOINT");
        String bucket = required("AI_AGENT_ARTIFACT_S3_BUCKET");
        String accessKey = required("AI_AGENT_ARTIFACT_S3_ACCESS_KEY");
        String secretKey = required("AI_AGENT_ARTIFACT_S3_SECRET_KEY");
        String region = value("AI_AGENT_ARTIFACT_S3_REGION", "us-east-1");
        String prefix = value("AI_AGENT_ARTIFACT_S3_PREFIX", "integration-java");
        boolean pathStyle = Boolean.parseBoolean(value("AI_AGENT_ARTIFACT_S3_PATH_STYLE", "true"));
        ArtifactS3Properties properties = new ArtifactS3Properties(endpoint, bucket, region, pathStyle,
                accessKey, secretKey, prefix, 5, 30);
        String artifactId = value("AI_AGENT_ARTIFACT_S3_PROBE_ID",
                "java-probe-" + UUID.randomUUID().toString().replace("-", "").toLowerCase(Locale.ROOT));
        String key = properties.getKeyBuilder().build(artifactId);
        byte[] content = ("artifact-minio-probe:" + artifactId).getBytes(StandardCharsets.UTF_8);

        try (S3Client client = new ArtifactS3Configuration().artifactS3Client(properties)) {
            client.putObject(PutObjectRequest.builder().bucket(bucket).key(key)
                    .contentType("text/plain").metadata(java.util.Map.of(
                            "artifactid", artifactId,
                            "mimetype", "text/plain",
                            "sha256", org.apache.commons.codec.digest.DigestUtils.sha256Hex(content)
                    )).build(), RequestBody.fromBytes(content));
            S3ArtifactContentStoreBackend backend = new S3ArtifactContentStoreBackend(client, properties);
            ArtifactContentLocator locator = new ArtifactContentLocator(ArtifactStorageType.S3, key, key);

            assertEquals(content.length, backend.inspect(locator).getSize());
            assertArrayEquals(content, backend.readPreview(locator, 4096));
            try (var input = backend.openDownload(locator)) {
                assertArrayEquals(content, input.readAllBytes());
            }
        }
    }

    private String required(String name) {
        String value = System.getenv(name);
        Assume.assumeTrue(name + " is required", value != null && !value.isBlank());
        return value.trim();
    }

    private String value(String name, String defaultValue) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? defaultValue : value.trim();
    }
}
