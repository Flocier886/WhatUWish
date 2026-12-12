package com.flocier.api.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.io.Serial;
import java.io.Serializable;
import java.util.List;

@Data
@Builder
@AllArgsConstructor
@NoArgsConstructor
public class AutoAgentRequestDTO implements Serializable {
    @Serial
    private static final long serialVersionUID = 1L;

    /**
     * AI智能体ID
     */
    private String aiAgentId;

    /**
     * 用户消息
     */
    private String message;

    /**
     * 会话ID
     */
    private String sessionId;

    /**
     * 最大执行步数。
     *
     * @deprecated D-026：预算由服务端唯一决定。该字段仅为旧客户端兼容保留，
     *             dev/prod 收到非空值时会忽略并记录 warn，不再覆盖服务端配置。
     */
    @Deprecated
    private Integer maxStep;

    /** 本轮选择的稳定会话文件 ID；凭据只从请求头读取。 */
    private List<String> fileIds;

    /** 被替代的旧 Run；为空表示普通追加。 */
    private String supersedesRunId;

    /** EDIT / REGENERATE；与 supersedesRunId 同时出现。 */
    private String supersedeMode;

}
