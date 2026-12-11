-- T-20261211-127 会话级持久 SSE event_seq
-- 只提交文件，不自动执行；由 W5 在临时 schema 验证后再由用户确认执行。
-- 语义：session_ledger.event_seq 是会话内 SSE 高水位；delta/进度帧占号但不逐帧回写，
--       durable 帧用 GREATEST 回写，保证进程重启后从水位 + 1 继续。
-- 幂等：字段已存在时执行 SELECT 1，不重复 ALTER。

SET @session_schema = DATABASE();

SELECT IF(
    EXISTS(
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = @session_schema
          AND table_name = 'session_ledger'
          AND column_name = 'event_seq'
    ),
    'SELECT 1',
    'ALTER TABLE session_ledger ADD COLUMN event_seq BIGINT NOT NULL DEFAULT 0 COMMENT ''会话内 SSE 高水位；delta 占号但不逐帧回写'' AFTER last_active_at'
) INTO @session_sql;
PREPARE session_statement FROM @session_sql;
EXECUTE session_statement;
DEALLOCATE PREPARE session_statement;

-- 回滚：ALTER TABLE session_ledger DROP COLUMN event_seq;
