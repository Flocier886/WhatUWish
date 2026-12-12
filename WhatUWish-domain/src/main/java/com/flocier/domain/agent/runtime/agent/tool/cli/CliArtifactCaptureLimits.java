package com.flocier.domain.agent.runtime.agent.tool.cli;

/**
 * CLI / browser 产物捕获预算。默认值与任务卡一致，并允许通过 JVM 属性覆盖：
 * {@code whatuwish.capture.max-file-bytes}、{@code ...total-bytes}、{@code ...max-files}、
 * {@code ...max-depth}、{@code ...lease-timeout-ms}。
 *
 * <p>本仓的 HostCliProperties 位于 types 模块，任务卡允许路径不含该模块；因此这里保持
 * 默认值 + 系统属性覆盖，不新增配置体系。</p>
 */
public record CliArtifactCaptureLimits(long maxFileBytes, long totalBytes, int maxFiles,
                                       int maxDepth, long leaseTimeoutMs) {
    public static final long DEFAULT_MAX_FILE_BYTES = 65L * 1024L * 1024L;
    public static final long DEFAULT_TOTAL_BYTES = 256L * 1024L * 1024L;
    public static final int DEFAULT_MAX_FILES = 21;
    public static final int DEFAULT_MAX_DEPTH = 4;
    public static final long DEFAULT_LEASE_TIMEOUT_MS = 30_000L;

    public static final String MAX_FILE_BYTES_PROPERTY = "whatuwish.capture.max-file-bytes";
    public static final String TOTAL_BYTES_PROPERTY = "whatuwish.capture.total-bytes";
    public static final String MAX_FILES_PROPERTY = "whatuwish.capture.max-files";
    public static final String MAX_DEPTH_PROPERTY = "whatuwish.capture.max-depth";
    public static final String LEASE_TIMEOUT_MS_PROPERTY = "whatuwish.capture.lease-timeout-ms";

    public CliArtifactCaptureLimits {
        if (maxFileBytes <= 0 || totalBytes <= 0 || maxFiles <= 0 || maxDepth <= 0 || leaseTimeoutMs < 0) {
            throw new IllegalArgumentException("产物捕获预算必须为正数");
        }
        if (maxFileBytes > totalBytes) {
            throw new IllegalArgumentException("单文件预算不能大于总量预算");
        }
    }

    public static CliArtifactCaptureLimits defaults() {
        return new CliArtifactCaptureLimits(
                longProperty(MAX_FILE_BYTES_PROPERTY, DEFAULT_MAX_FILE_BYTES),
                longProperty(TOTAL_BYTES_PROPERTY, DEFAULT_TOTAL_BYTES),
                intProperty(MAX_FILES_PROPERTY, DEFAULT_MAX_FILES),
                intProperty(MAX_DEPTH_PROPERTY, DEFAULT_MAX_DEPTH),
                longProperty(LEASE_TIMEOUT_MS_PROPERTY, DEFAULT_LEASE_TIMEOUT_MS));
    }

    /**
     * 用登记服务的实际上限收敛单文件预算，保证“可通过捕获预算”的文件也能被登记。
     * registrationMaxFileBytes <= 0 时视为未知（测试 mock/旧实现），保持原预算。
     */
    public CliArtifactCaptureLimits cappedBy(long registrationMaxFileBytes) {
        if (registrationMaxFileBytes <= 0 || registrationMaxFileBytes >= maxFileBytes) return this;
        return new CliArtifactCaptureLimits(registrationMaxFileBytes,
                Math.max(totalBytes, registrationMaxFileBytes), maxFiles, maxDepth, leaseTimeoutMs);
    }

    private static long longProperty(String key, long fallback) {
        String value = System.getProperty(key);
        if (value == null || value.isBlank()) return fallback;
        try {
            long parsed = Long.parseLong(value.trim());
            return parsed > 0 ? parsed : fallback;
        } catch (NumberFormatException ignored) {
            return fallback;
        }
    }

    private static int intProperty(String key, int fallback) {
        String value = System.getProperty(key);
        if (value == null || value.isBlank()) return fallback;
        try {
            int parsed = Integer.parseInt(value.trim());
            return parsed > 0 ? parsed : fallback;
        } catch (NumberFormatException ignored) {
            return fallback;
        }
    }
}
