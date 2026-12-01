package com.flocier.application.agent.userinput;

/** 回答入参：选项与自由文本都可选，但至少要满足一个合法回答方式。 */
public record UserInputAnswerCommand(String optionId, String text) {
}
