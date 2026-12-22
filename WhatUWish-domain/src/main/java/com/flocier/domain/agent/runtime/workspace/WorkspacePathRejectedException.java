package com.flocier.domain.agent.runtime.workspace;

/**
 * 工作区路径边界拒绝的稳定异常类型。
 *
 * <p>继承 {@link IllegalArgumentException} 以保持既有调用方与用户可见错误消息兼容；
 * 工具层据此写入结构化边界原因，来源边界策略无需解析中文错误字符串。</p>
 */
public class WorkspacePathRejectedException extends IllegalArgumentException {

    public static final String BOUNDARY_REASON = "workspace_path_rejected";

    public WorkspacePathRejectedException(String message) {
        super(message);
    }

    public WorkspacePathRejectedException(String message, Throwable cause) {
        super(message, cause);
    }
}
