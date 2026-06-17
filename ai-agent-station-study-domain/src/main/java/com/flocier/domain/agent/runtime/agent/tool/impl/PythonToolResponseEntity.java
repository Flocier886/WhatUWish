package com.flocier.domain.agent.runtime.agent.tool.impl;

import lombok.Data;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Data
public class PythonToolResponseEntity {

    /**
     * Python 工具是否执行成功。
     */
    private boolean success;

    /**
     * 供主链路直接展示或写入日志的文本输出。
     */
    private String output;

    /**
     * Python 工具返回的结构化数据体。
     */
    private Map<String, Object> structured = new LinkedHashMap<>();

    /**
     * Python 工具产物清单，后续可映射到 ledger artifact 账本。
     */
    private List<Map<String, Object>> artifacts = new ArrayList<>();

    /**
     * 失败时的错误码。
     */
    private String errorCode;

    /**
     * 失败时的错误信息。
     */
    private String errorMessage;

    /**
     * 额外元数据，例如调试信息、响应透传信息等。
     */
    private Map<String, Object> metadata = new LinkedHashMap<>();
}
