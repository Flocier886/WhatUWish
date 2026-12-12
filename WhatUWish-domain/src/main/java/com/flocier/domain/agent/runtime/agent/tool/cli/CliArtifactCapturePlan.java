package com.flocier.domain.agent.runtime.agent.tool.cli;

import java.nio.file.Path;
import java.util.List;

/**
 * 一次 CLI 调用的捕获计划。
 *
 * @param declaredOutput true 表示命令参数显式声明了输出根并已重写；false 表示走旧的工作区前后快照兜底。
 * @param root           实际扫描/登记目录（仅 declaredOutput=true 时使用）
 * @param rootRelative   workspace 相对路径，只用于结果展示
 * @param args           已重写后的 argv
 */
public record CliArtifactCapturePlan(String tool, String captureId, Path root, String rootRelative,
                                     boolean declaredOutput, List<String> args) {
    public CliArtifactCapturePlan {
        args = args == null ? List.of() : List.copyOf(args);
    }
}
