package com.flocier.application.agent.userinput;

import com.flocier.domain.agent.runtime.userinput.UserInputAnswer;
import com.flocier.domain.agent.runtime.userinput.UserInputAnswers;
import com.flocier.domain.agent.runtime.userinput.UserInputOptions;
import com.flocier.domain.agent.runtime.userinput.UserInputQuestions;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 多题校验矩阵、JSON 往返与续跑观察文本。 */
class UserInputAnswersTest {

    @Test
    void threeQuestionAnswersValidateAndDisplayInStableOrder() {
        List<Map<String, Object>> questions = List.of(
                question("q1", "研究范围", "覆盖哪些来源？", List.of(option("official", "仅官方文档")),
                        false, true),
                question("q2", "时间范围", "统计近多久？", List.of(), false, true),
                question("q3", "输出格式", "要哪些交付格式？", List.of(
                        option("md", "Markdown"), option("html", "HTML")), true, true));

        UserInputAnswers.Validation validation = UserInputAnswers.validate(questions, List.of(
                new UserInputAnswer("q3", List.of("md", "html"), "也可"),
                new UserInputAnswer("q1", List.of("official"), null),
                new UserInputAnswer("q2", null, "近 30 天")));

        assertTrue(validation.valid());
        assertEquals(3, validation.answers().size());
        assertEquals("q1", validation.answers().get(0).get("questionId"));
        assertEquals(List.of("official"), validation.answers().get(0).get("optionIds"));
        assertEquals("近 30 天", validation.answers().get(1).get("text"));

        String answersJson = UserInputAnswers.toJson(validation.answers());
        List<Map<String, Object>> roundTrip = UserInputAnswers.parse(answersJson);
        assertEquals(3, roundTrip.size());
        assertEquals(List.of("md", "html"), roundTrip.get(2).get("optionIds"));

        String display = UserInputAnswers.display(UserInputQuestions.toJson(questions), answersJson);
        assertTrue(display.contains("1. [研究范围] 覆盖哪些来源？：仅官方文档"));
        assertTrue(display.contains("2. [时间范围] 统计近多久？：近 30 天"));
        assertTrue(display.contains("3. [输出格式] 要哪些交付格式？：Markdown、HTML（其他：也可）"));
    }

    @Test
    void missingExtraDuplicateOrUnknownQuestionIsRejected() {
        List<Map<String, Object>> questions = threeQuestions();

        assertCode(UserInputAnswers.CODE_COUNT_MISMATCH, questions, List.of(
                new UserInputAnswer("q1", List.of("official"), null),
                new UserInputAnswer("q2", null, "近 30 天")));

        assertCode(UserInputAnswers.CODE_COUNT_MISMATCH, questions, List.of(
                new UserInputAnswer("q1", List.of("official"), null),
                new UserInputAnswer("q2", null, "近 30 天"),
                new UserInputAnswer("q3", List.of("md"), null),
                new UserInputAnswer("q4", null, "多余")));

        assertCode(UserInputAnswers.CODE_COUNT_MISMATCH, questions, List.of(
                new UserInputAnswer("q1", List.of("official"), null),
                new UserInputAnswer("q1", List.of("official"), null),
                new UserInputAnswer("q3", List.of("md"), null)));
    }

    @Test
    void optionRulesRejectUnknownSingleMultiAndOtherViolations() {
        List<Map<String, Object>> questions = List.of(
                question("q1", null, "单选", List.of(option("a", "A"), option("b", "B")), false, false),
                question("q2", null, "多选", List.of(option("x", "X")), true, true));

        assertCode(UserInputAnswers.CODE_OPTION_INVALID, questions, List.of(
                new UserInputAnswer("q1", List.of("missing"), null),
                new UserInputAnswer("q2", List.of("x"), null)));

        assertCode(UserInputAnswers.CODE_SHAPE_INVALID, questions, List.of(
                new UserInputAnswer("q1", List.of("a", "b"), null),
                new UserInputAnswer("q2", List.of("x"), null)));

        assertCode(UserInputAnswers.CODE_MISSING, questions, List.of(
                new UserInputAnswer("q1", List.of("a"), null),
                new UserInputAnswer("q2", List.of(), null)));

        assertCode(UserInputAnswers.CODE_OTHER_NOT_ALLOWED, questions, List.of(
                new UserInputAnswer("q1", List.of("a"), "补充"),
                new UserInputAnswer("q2", List.of("x"), null)));
    }

    @Test
    void textRulesAllowOtherOnlyWhenConfiguredAndRejectOversize() {
        List<Map<String, Object>> questions = List.of(
                question("q1", null, "自由文本", List.of(), false, true),
                question("q2", null, "不允许其他", List.of(option("a", "A")), false, false));

        assertTrue(UserInputAnswers.validate(questions, List.of(
                new UserInputAnswer("q1", null, "只有文本"),
                new UserInputAnswer("q2", List.of("a"), null))).valid());

        assertCode(UserInputAnswers.CODE_MISSING, questions, List.of(
                new UserInputAnswer("q1", null, "  "),
                new UserInputAnswer("q2", List.of("a"), null)));

        assertCode(UserInputAnswers.CODE_OTHER_NOT_ALLOWED, questions, List.of(
                new UserInputAnswer("q1", null, "文本"),
                new UserInputAnswer("q2", null, "没有选项的文本")));

        List<Map<String, Object>> one = List.of(question("q1", null, "自由文本", List.of(), false, true));
        assertCode(UserInputAnswers.CODE_TOO_LONG, one, List.of(
                new UserInputAnswer("q1", null, "x".repeat(UserInputAnswers.MAX_TEXT + 1))));
    }

    @Test
    void legacySingleRecordStillResolvesAndDisplaysOldShape() {
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setQuestion("用什么口径？");
        record.setOptionsJson(UserInputOptions.toJson(List.of(option("opt_1", "按注册时间"))));
        record.setAllowFreeText(true);
        record.setAnswerOptionId("opt_1");

        List<Map<String, Object>> resolved = UserInputQuestions.resolve(record);

        assertEquals(1, resolved.size());
        assertEquals("q1", UserInputQuestions.id(resolved.get(0)));
        assertEquals("按注册时间", UserInputOptions.answerDisplay(record));
    }

    private void assertCode(String expected, List<Map<String, Object>> questions,
                            List<UserInputAnswer> answers) {
        UserInputAnswers.Validation validation = UserInputAnswers.validate(questions, answers);
        assertFalse(validation.valid());
        assertEquals(expected, validation.errorCode());
    }

    private List<Map<String, Object>> threeQuestions() {
        return List.of(
                question("q1", "研究范围", "覆盖哪些来源？", List.of(option("official", "仅官方文档")),
                        false, true),
                question("q2", "时间范围", "统计近多久？", List.of(), false, true),
                question("q3", "输出格式", "要哪些交付格式？", List.of(option("md", "Markdown")),
                        false, true));
    }

    private Map<String, Object> question(String id, String header, String text,
                                         List<Map<String, Object>> options,
                                         boolean multiSelect, boolean allowOther) {
        Map<String, Object> question = new LinkedHashMap<>();
        question.put("id", id);
        if (header != null) question.put("header", header);
        question.put("question", text);
        question.put("options", options);
        question.put("multiSelect", multiSelect);
        question.put("allowOther", allowOther);
        return question;
    }

    private Map<String, Object> option(String id, String label) {
        Map<String, Object> option = new LinkedHashMap<>();
        option.put("id", id);
        option.put("label", label);
        return option;
    }
}
