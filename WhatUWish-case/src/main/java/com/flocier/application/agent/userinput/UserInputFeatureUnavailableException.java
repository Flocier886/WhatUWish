package com.flocier.application.agent.userinput;

/** HITL 未启用（默认）或表未迁移：接口统一 503，不写半截数据。 */
public class UserInputFeatureUnavailableException extends RuntimeException {
    public UserInputFeatureUnavailableException() {
        super("用户提问功能尚未启用");
    }
}
