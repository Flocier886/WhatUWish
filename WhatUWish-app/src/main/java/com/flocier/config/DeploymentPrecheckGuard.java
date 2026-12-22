package com.flocier.config;

import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.nio.file.InvalidPathException;
import java.nio.file.Path;

/**
 * 生产部署前置守卫（OM-01 / T-20261217-300）。
 *
 * <p>生产环境不能沿用只适合单进程/开发目录的危险默认值：
 * 工作区与本地产物根目录默认是相对进程工作目录的路径，容器或多 Java 实例会各自落到
 * 不同目录，导致共享文件系统与产物不可达；代码执行/桌面能力依赖 Java→Python 桥接令牌，
 * 桌面接管还依赖 code-execution 同时开启，否则工具不会装配或只在运行期才失败。</p>
 *
 * <p>本守卫只在 prod profile 装配，失败信息只包含配置键与原因，不回显路径、令牌或密钥值；
 * dev / test profile 不触发，保持本地行为不变。</p>
 */
@Component
@Profile("prod")
public class DeploymentPrecheckGuard implements InitializingBean {

    private static final String LOCAL_STORAGE = "local_artifact_storage";
    private static final String S3_STORAGE = "s3_object_storage";

    private final String workspaceRoot;
    private final String localArtifactRoot;
    private final String writeStorageType;
    private final boolean s3Enabled;
    private final String bridgeToken;
    private final boolean codeExecutionEnabled;
    private final boolean codeInterpreterEnabled;
    private final boolean desktopControlEnabled;

    public DeploymentPrecheckGuard(
            @Value("${conversation.files.workspace-root:data/run-workspaces}") String workspaceRoot,
            @Value("${artifact.content.local-root:}") String localArtifactRoot,
            @Value("${artifact.content.write-storage-type:local_artifact_storage}") String writeStorageType,
            @Value("${artifact.content.s3.enabled:false}") boolean s3Enabled,
            @Value("${conversation.material.bridge-token:}") String bridgeToken,
            @Value("${conversation.code-execution.enabled:false}") boolean codeExecutionEnabled,
            @Value("${conversation.code-interpreter.enabled:false}") boolean codeInterpreterEnabled,
            @Value("${conversation.desktop-control.enabled:false}") boolean desktopControlEnabled) {
        this.workspaceRoot = workspaceRoot;
        this.localArtifactRoot = localArtifactRoot;
        this.writeStorageType = writeStorageType;
        this.s3Enabled = s3Enabled;
        this.bridgeToken = bridgeToken;
        this.codeExecutionEnabled = codeExecutionEnabled;
        this.codeInterpreterEnabled = codeInterpreterEnabled;
        this.desktopControlEnabled = desktopControlEnabled;
    }

    @Override
    public void afterPropertiesSet() {
        requireAbsolute(workspaceRoot, "conversation.files.workspace-root");
        requireAbsolute(localArtifactRoot, "artifact.content.local-root");

        String storageType = writeStorageType == null ? "" : writeStorageType.trim();
        if (!LOCAL_STORAGE.equals(storageType) && !S3_STORAGE.equals(storageType)) {
            throw new IllegalStateException(
                    "artifact.content.write-storage-type 必须是 local_artifact_storage 或 s3_object_storage");
        }
        if (S3_STORAGE.equals(storageType) && !s3Enabled) {
            throw new IllegalStateException(
                    "artifact.content.write-storage-type=s3_object_storage 时必须同时开启 artifact.content.s3.enabled=true");
        }

        if (desktopControlEnabled && !codeExecutionEnabled) {
            throw new IllegalStateException(
                    "conversation.desktop-control.enabled=true 时必须同时开启 conversation.code-execution.enabled=true");
        }
        if ((codeExecutionEnabled || codeInterpreterEnabled || desktopControlEnabled)
                && !StringUtils.hasText(bridgeToken)) {
            throw new IllegalStateException(
                    "启用 conversation.code-execution.enabled / conversation.code-interpreter.enabled / "
                            + "conversation.desktop-control.enabled 时必须配置 conversation.material.bridge-token");
        }
    }

    private void requireAbsolute(String value, String configKey) {
        if (!StringUtils.hasText(value)) {
            throw new IllegalStateException(
                    "生产环境必须显式配置 " + configKey + " 为绝对路径，不能使用进程工作目录默认值");
        }
        Path path;
        try {
            path = Path.of(value.trim());
        } catch (InvalidPathException exception) {
            throw new IllegalStateException("生产环境配置 " + configKey + " 不是有效路径");
        }
        if (!path.isAbsolute()) {
            throw new IllegalStateException(
                    "生产环境配置 " + configKey + " 必须为绝对路径（多实例/容器需共享或持久挂载目录）");
        }
    }
}
