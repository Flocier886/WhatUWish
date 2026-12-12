package com.flocier.types.artifact.exception;

import com.flocier.types.artifact.model.ArtifactAccessState;

/**
 * HTTP 层可映射的用户内容访问失败，不携带内部定位信息。
 *
 * <p>T-20261212-145：在既有访问态之外增加稳定业务码（如 {@code VERSION_NOT_FOUND} /
 * {@code VERSION_STALE}），不改变原有构造路径：默认码仍是访问态名称。</p>
 */
public class ArtifactContentAccessException extends RuntimeException {
    private final ArtifactAccessState state;
    private final String code;

    public ArtifactContentAccessException(ArtifactAccessState state) {
        this(state, state == null ? null : state.name());
    }

    public ArtifactContentAccessException(ArtifactAccessState state, String code) {
        super(code == null ? state.name() : code);
        this.state = state;
        this.code = code == null ? (state == null ? null : state.name()) : code;
    }

    public ArtifactAccessState getState() {
        return state;
    }

    /** 稳定业务码；旧构造路径等于访问态名称。 */
    public String getCode() {
        return code;
    }
}
