package com.flocier.test.eval.model;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

import java.util.Locale;

public enum EvalLifecycleStatus {
    PLANNED,
    ACTIVE,
    EXPECTED_FAIL,
    BLOCKED,
    RETIRED;

    @JsonCreator
    public static EvalLifecycleStatus from(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return EvalLifecycleStatus.valueOf(value.trim().toUpperCase(Locale.ROOT).replace('-', '_'));
    }

    @JsonValue
    public String jsonValue() {
        return name().toLowerCase(Locale.ROOT).replace('_', '-');
    }

    public boolean isRunnable() {
        return this == ACTIVE || this == EXPECTED_FAIL || this == BLOCKED;
    }
}
