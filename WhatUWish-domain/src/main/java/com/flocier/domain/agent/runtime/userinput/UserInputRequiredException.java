package com.flocier.domain.agent.runtime.userinput;

/**
 * 工具事实已写入后，通知主工作流以暂停结束本次 Run。
 *
 * <p>与桌面接管不同，提问记录由工具在抛信号前写入，这里只携带记录快照。</p>
 */
public class UserInputRequiredException extends RuntimeException {

    private final UserInputRequestRecord request;

    public UserInputRequiredException(UserInputRequestRecord request) {
        super("等待用户回答问题");
        this.request = request;
    }

    public UserInputRequestRecord getRequest() {
        return request;
    }
}
