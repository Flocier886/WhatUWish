package com.flocier.domain.agent.runtime.userinput;

import java.util.List;

/**
 * 单个问题的回答输入。
 *
 * <p>questionId 对应问题快照的 id；optionIds 为所选选项；text 为用户自由文本/其他。
 * 三者组合是否合法由 {@link UserInputAnswers#validate} 按题目属性统一判定。</p>
 */
public record UserInputAnswer(String questionId, List<String> optionIds, String text) {
}
