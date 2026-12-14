/**
 * 三类上下文（对话选段 / 代码评论 / 网页元素）共用的条数与序列化字符预算。
 *
 * 独立成模块是为了避免 conversationSelectionContext ↔ webElementContext 的循环依赖：
 * 两边都需要常量，但只有 conversationSelectionContext 依赖 web 的解析函数。
 */
export const MAX_PROMPT_CONTEXT_COUNT = 24;
export const MAX_PROMPT_CONTEXT_TOTAL_CHARS = 24_000;
