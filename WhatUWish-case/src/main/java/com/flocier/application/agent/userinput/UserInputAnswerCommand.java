package com.flocier.application.agent.userinput;

import com.flocier.domain.agent.runtime.userinput.UserInputAnswer;

import java.util.List;

/**
 * 回答入参：旧客户端用 optionId/text 回答单题；新客户端用 answers 一次回答全部题目。
 * 两者互斥由应用层判定，旧形态只对单题记录有效。
 */
public record UserInputAnswerCommand(String optionId, String text, List<UserInputAnswer> answers) {

    /** 兼容旧构造调用。 */
    public UserInputAnswerCommand(String optionId, String text) {
        this(optionId, text, null);
    }
}
