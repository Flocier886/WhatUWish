package com.flocier.test.eval.loader;

public class EvalCaseValidationException extends RuntimeException {
    private final String caseId;

    public EvalCaseValidationException(String caseId, String message) {
        super((caseId == null ? "<unknown>" : caseId) + ": " + message);
        this.caseId = caseId;
    }

    public String caseId() {
        return caseId;
    }
}
