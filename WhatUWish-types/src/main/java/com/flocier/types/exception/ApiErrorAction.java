package com.flocier.types.exception;

/** 前端错误提示的下一步动作；由后端稳定输出，前端按 action 选择按钮。 */
public enum ApiErrorAction {
    LOGIN,
    RETRY,
    BACK,
    FIX_INPUT,
    CONTACT_SUPPORT,
    REFRESH
}
