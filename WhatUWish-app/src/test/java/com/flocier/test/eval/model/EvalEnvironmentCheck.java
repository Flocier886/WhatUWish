package com.flocier.test.eval.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

@JsonIgnoreProperties(ignoreUnknown = true)
public record EvalEnvironmentCheck(String name, Status status, String detail) {
    public enum Status {
        PASSED,
        FAILED,
        SKIPPED
    }
}
