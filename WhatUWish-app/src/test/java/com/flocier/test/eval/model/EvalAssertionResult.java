package com.flocier.test.eval.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

@JsonIgnoreProperties(ignoreUnknown = true)
public record EvalAssertionResult(
        String type,
        String label,
        Status status,
        String expected,
        String actual,
        String message
) {
    public enum Status {
        PASSED,
        FAILED,
        UNVERIFIED
    }

    public static EvalAssertionResult passed(String type, String label, String expected, String actual) {
        return new EvalAssertionResult(type, label, Status.PASSED, expected, actual, null);
    }

    public static EvalAssertionResult failed(String type, String label, String expected, String actual, String message) {
        return new EvalAssertionResult(type, label, Status.FAILED, expected, actual, message);
    }

    public static EvalAssertionResult unverified(String type, String label, String expected, String message) {
        return new EvalAssertionResult(type, label, Status.UNVERIFIED, expected, null, message);
    }
}
