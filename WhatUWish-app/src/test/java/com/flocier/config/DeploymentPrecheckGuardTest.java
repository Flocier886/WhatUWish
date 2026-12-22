package com.flocier.config;

import org.junit.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 生产部署前置守卫：用真实 Spring 上下文验证 profile 激活与配置失败语义。
 *
 * <p>覆盖共享文件系统绝对路径、产物写入后端一致性、Python 桥接令牌与桌面/代码执行联动，
 * 以及 dev/test 不触发守卫（本地行为不变）。失败信息不得回显令牌或路径值。</p>
 */
public class DeploymentPrecheckGuardTest {

    private static final String ABSOLUTE_WORKSPACE = Path.of(System.getProperty("java.io.tmpdir"))
            .toAbsolutePath().resolve("whatuwish-workspace-test").toString();
    private static final String ABSOLUTE_ARTIFACT = Path.of(System.getProperty("java.io.tmpdir"))
            .toAbsolutePath().resolve("whatuwish-artifact-test").toString();
    private static final String BRIDGE_TOKEN = "bridge-token-for-guard-test";

    private ApplicationContextRunner runner(String... activeProfiles) {
        return new ApplicationContextRunner()
                .withUserConfiguration(DeploymentPrecheckGuard.class)
                .withInitializer(context -> context.getEnvironment().setActiveProfiles(activeProfiles));
    }

    private ApplicationContextRunner prod() {
        return runner("prod").withPropertyValues(
                "conversation.files.workspace-root=" + ABSOLUTE_WORKSPACE,
                "artifact.content.local-root=" + ABSOLUTE_ARTIFACT);
    }

    private void assertProdFailsWithMessage(ApplicationContextRunner contextRunner, String expectedText) {
        contextRunner.run(context -> {
            assertThat(context).hasFailed();
            Throwable failure = context.getStartupFailure();
            assertThat(failure).hasMessageContaining(expectedText);
            assertThat(failure).hasMessageNotContaining(BRIDGE_TOKEN);
            assertThat(failure).hasMessageNotContaining(ABSOLUTE_WORKSPACE);
            assertThat(failure).hasMessageNotContaining(ABSOLUTE_ARTIFACT);
        });
    }

    @Test
    public void prodStartsWithExplicitAbsoluteRootsAndNoToolsEnabled() {
        prod().run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).hasSingleBean(DeploymentPrecheckGuard.class);
        });
    }

    @Test
    public void prodFailsWhenWorkspaceRootUsesRelativeDefault() {
        runner("prod")
                .withPropertyValues("artifact.content.local-root=" + ABSOLUTE_ARTIFACT)
                .run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(context.getStartupFailure())
                            .hasMessageContaining("conversation.files.workspace-root");
                });
    }

    @Test
    public void prodFailsWhenWorkspaceRootIsExplicitlyRelative() {
        assertProdFailsWithMessage(
                prod().withPropertyValues("conversation.files.workspace-root=data/run-workspaces"),
                "conversation.files.workspace-root");
    }

    @Test
    public void prodFailsWhenArtifactLocalRootIsMissing() {
        runner("prod")
                .withPropertyValues(
                        "conversation.files.workspace-root=" + ABSOLUTE_WORKSPACE,
                        "artifact.content.local-root=")
                .run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(context.getStartupFailure())
                            .hasMessageContaining("artifact.content.local-root");
                });
    }

    @Test
    public void prodFailsWhenArtifactLocalRootIsRelative() {
        assertProdFailsWithMessage(
                prod().withPropertyValues("artifact.content.local-root=data/artifact-storage"),
                "artifact.content.local-root");
    }

    @Test
    public void prodFailsWhenWriteStorageTypeIsUnknown() {
        assertProdFailsWithMessage(
                prod().withPropertyValues("artifact.content.write-storage-type=filesystem"),
                "artifact.content.write-storage-type");
    }

    @Test
    public void prodFailsWhenS3WriteStorageWithoutS3Enabled() {
        assertProdFailsWithMessage(
                prod().withPropertyValues(
                        "artifact.content.write-storage-type=s3_object_storage",
                        "artifact.content.s3.enabled=false"),
                "artifact.content.s3.enabled");
    }

    @Test
    public void prodStartsWhenS3WriteStorageIsEnabled() {
        prod().withPropertyValues(
                        "artifact.content.write-storage-type=s3_object_storage",
                        "artifact.content.s3.enabled=true")
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context).hasSingleBean(DeploymentPrecheckGuard.class);
                });
    }

    @Test
    public void prodFailsWhenDesktopControlEnabledWithoutCodeExecution() {
        assertProdFailsWithMessage(
                prod().withPropertyValues(
                        "conversation.desktop-control.enabled=true",
                        "conversation.code-execution.enabled=false",
                        "conversation.material.bridge-token=" + BRIDGE_TOKEN),
                "conversation.desktop-control.enabled");
    }

    @Test
    public void prodFailsWhenCodeExecutionEnabledWithoutBridgeToken() {
        assertProdFailsWithMessage(
                prod().withPropertyValues("conversation.code-execution.enabled=true"),
                "conversation.material.bridge-token");
    }

    @Test
    public void prodFailsWhenCodeInterpreterEnabledWithoutBridgeToken() {
        assertProdFailsWithMessage(
                prod().withPropertyValues("conversation.code-interpreter.enabled=true"),
                "conversation.material.bridge-token");
    }

    @Test
    public void prodFailsWhenDesktopControlEnabledWithoutBridgeToken() {
        assertProdFailsWithMessage(
                prod().withPropertyValues(
                        "conversation.desktop-control.enabled=true",
                        "conversation.code-execution.enabled=true"),
                "conversation.material.bridge-token");
    }

    @Test
    public void prodStartsWhenPythonToolsEnabledWithBridgeToken() {
        prod().withPropertyValues(
                        "conversation.desktop-control.enabled=true",
                        "conversation.code-execution.enabled=true",
                        "conversation.code-interpreter.enabled=true",
                        "conversation.material.bridge-token=" + BRIDGE_TOKEN)
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context).hasSingleBean(DeploymentPrecheckGuard.class);
                });
    }

    @Test
    public void devProfileDoesNotActivateGuardEvenWithDangerousDefaults() {
        runner("dev").run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).doesNotHaveBean(DeploymentPrecheckGuard.class);
        });
    }

    @Test
    public void testProfileDoesNotActivateGuardEvenWithDangerousDefaults() {
        runner("test").run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).doesNotHaveBean(DeploymentPrecheckGuard.class);
        });
    }
}
