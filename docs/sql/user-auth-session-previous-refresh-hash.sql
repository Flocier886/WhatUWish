-- T-172 / D-081：刷新会话记录上一代刷新令牌摘要，用于检测顺序重放。
-- 只新增列与索引，不改既有列；脚本可重复执行。
--
-- 语义：rotate 时把旧的 refresh_token_hash 原子写入 previous_refresh_token_hash，
-- 再把 refresh_token_hash 更新为新摘要。刷新时当前摘要未命中、previous 摘要命中，
-- 即说明旧令牌被顺序重放；按 session_id 在独立事务中吊销整条会话链。
-- 只覆盖上一代重放；多代历史重放（T0 在 T2 之后重放）仍是已登记残余风险。
--
-- 执行方式（任选其一）：
--   mysql -h 127.0.0.1 -P 3306 -u <user> -p <schema> < docs/sql/user-auth-session-previous-refresh-hash.sql
--   或在数据库客户端中整体执行本文件。

SET @auth_schema = DATABASE();

SET @ddl := IF(
    (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = @auth_schema AND TABLE_NAME = 'user_auth_session'
       AND COLUMN_NAME = 'previous_refresh_token_hash') = 0,
    'ALTER TABLE user_auth_session ADD COLUMN previous_refresh_token_hash CHAR(64) NULL COMMENT ''上一代刷新令牌 SHA-256 摘要，仅用于检测顺序重放；明文不落库'' AFTER refresh_token_hash',
    'SELECT 1');
PREPARE auth_stmt FROM @ddl;
EXECUTE auth_stmt;
DEALLOCATE PREPARE auth_stmt;

-- 每个上一代摘要最多属于一个会话；允许 NULL（未发生轮换的历史行仍可为空）。
SET @ddl := IF(
    (SELECT COUNT(*) FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = @auth_schema AND TABLE_NAME = 'user_auth_session'
       AND INDEX_NAME = 'uk_user_auth_session_previous_refresh_hash') = 0,
    'ALTER TABLE user_auth_session ADD UNIQUE KEY uk_user_auth_session_previous_refresh_hash (previous_refresh_token_hash)',
    'SELECT 1');
PREPARE auth_stmt FROM @ddl;
EXECUTE auth_stmt;
DEALLOCATE PREPARE auth_stmt;

-- 回滚（手工执行，确认无新数据依赖后）：
-- ALTER TABLE user_auth_session DROP KEY uk_user_auth_session_previous_refresh_hash,
--     DROP COLUMN previous_refresh_token_hash;
