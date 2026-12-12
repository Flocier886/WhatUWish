package com.flocier.domain.agent.runtime.agent.tool.cli;

import java.util.Map;

/** 捕获前置校验失败；只携带可安全展示的 code/message/details。 */
public final class CliCaptureException extends Exception {
    private final CliArtifactFailure reason;
    private final Map<String, Object> details;

    public CliCaptureException(CliArtifactFailure reason, String message, Map<String, Object> details) {
        super(message);
        this.reason = reason == null ? CliArtifactFailure.CAPTURE_REGISTRATION_FAILED : reason;
        this.details = details == null ? Map.of() : Map.copyOf(details);
    }

    public CliCaptureException(CliArtifactFailure reason) {
        this(reason, reason.message(), Map.of());
    }

    public CliArtifactFailure reason() {
        return reason;
    }

    public String code() {
        return reason.code();
    }

    public Map<String, Object> details() {
        return details;
    }
}
