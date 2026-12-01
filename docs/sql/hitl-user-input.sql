-- T-20261130-08 HITL 用户输入请求表
-- 只提交文件，不自动执行；执行 DDL 需用户或 product-lead 明确同意。
-- 回滚：
--   DROP TABLE IF EXISTS run_user_input_request;

CREATE TABLE IF NOT EXISTS run_user_input_request (
    request_id        VARCHAR(64)  NOT NULL COMMENT 'ui_ 前缀的用户输入请求标识',
    run_id            VARCHAR(64)  NOT NULL COMMENT '源 Run',
    session_id        VARCHAR(64)  NOT NULL COMMENT '归属会话',
    user_id           VARCHAR(64)  NULL COMMENT '归属用户；历史空值按不可见处理',
    tool_call_id      VARCHAR(128) NULL COMMENT '续跑配对用的 tool_call_id',
    kind              VARCHAR(32)  NOT NULL DEFAULT 'QUESTION' COMMENT 'QUESTION；PLAN_APPROVAL 由后续任务加入',
    question          TEXT         NOT NULL COMMENT '问题正文，服务端限长 2000',
    options_json      TEXT         NULL COMMENT '选项 JSON 数组 [{id,label,description}]',
    allow_free_text   TINYINT(1)   NOT NULL DEFAULT 1 COMMENT '是否允许自由文本回答',
    status            VARCHAR(16)  NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/ANSWERED/EXPIRED/CANCELLED',
    answer_option_id  VARCHAR(64)  NULL COMMENT '选择的选项',
    answer_text       TEXT         NULL COMMENT '自由文本回答',
    resume_request_id VARCHAR(64)  NULL COMMENT '回答成功后生成的续跑请求标识',
    resume_run_id     VARCHAR(64)  NULL COMMENT '续跑 Run；CAS 认领成功后写入',
    expires_at        DATETIME     NULL COMMENT '过期时间；NULL 表示不过期，惰性判定',
    created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    answered_at       DATETIME     NULL,
    PRIMARY KEY (request_id),
    UNIQUE KEY uk_run_user_input_resume_request (resume_request_id),
    KEY idx_run_user_input_run_status (run_id, status),
    KEY idx_run_user_input_user_status (user_id, status),
    KEY idx_run_user_input_session_status (session_id, status)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = 'HITL 用户提问与回答';
