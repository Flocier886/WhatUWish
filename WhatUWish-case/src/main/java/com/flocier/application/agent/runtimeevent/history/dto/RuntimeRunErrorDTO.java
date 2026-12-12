package com.flocier.application.agent.runtimeevent.history.dto;

/** Run 摘要里的错误形状：与前端 RunError（code/message）一致；无错误时整个对象为 null。 */
public final class RuntimeRunErrorDTO {

    private final String code;
    private final String message;

    public RuntimeRunErrorDTO(String code, String message) {
        this.code = code;
        this.message = message;
    }

    public String getCode() { return code; }
    public String getMessage() { return message; }
}
