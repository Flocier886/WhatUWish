package com.flocier.types.auth.exception;

/** 密码不满足策略。错误码稳定，文案可面向用户展示，不包含密码内容。 */
public class PasswordPolicyException extends RuntimeException {

    private final String code;

    public PasswordPolicyException(String code, String message) {
        super(message);
        this.code = code;
    }

    public String getCode() {
        return code;
    }
}
