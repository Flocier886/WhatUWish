-- T-20261129-03 会话生命周期迁移
-- 只提交文件，不在共享库自动执行。请在测试/生产库由用户确认后手工执行。
-- 执行前确认：session.lifecycle.enabled 保持 false；执行并验证后再改为 true。

ALTER TABLE session_ledger
    ADD COLUMN pinned TINYINT(1) NOT NULL DEFAULT 0 COMMENT '置顶',
    ADD COLUMN archived TINYINT(1) NOT NULL DEFAULT 0 COMMENT '归档',
    ADD COLUMN deleted_at DATETIME NULL COMMENT '软删除时间';

ALTER TABLE conversation_file_session
    ADD COLUMN deleted_at DATETIME NULL COMMENT '随会话软删除';

-- 注意：user-account-foundation.sql 已创建 idx_session_ledger_user_active (user_id, last_active_at)。
-- 生命周期索引改用独立名称，避免同名冲突；两个索引并存（旧索引继续服务不带生命周期过滤的分页查询）。
CREATE INDEX idx_session_ledger_user_lifecycle
    ON session_ledger (user_id, deleted_at, archived, pinned, last_active_at);

-- 回滚（先把 session.lifecycle.enabled 置回 false）：
-- ALTER TABLE session_ledger DROP INDEX idx_session_ledger_user_lifecycle,
--     DROP COLUMN deleted_at, DROP COLUMN archived, DROP COLUMN pinned;
-- ALTER TABLE conversation_file_session DROP COLUMN deleted_at;
