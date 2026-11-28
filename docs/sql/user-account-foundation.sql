-- 用户账户地基：账号、刷新会话，以及会话/运行/文件/桌面接管/浏览器的归属列。
-- 只新增，不删除、不改名既有表；历史数据的 user_id 保持为空，不自动分配。
-- 脚本可重复执行：列与索引通过 information_schema 判断后再创建。
--
-- 执行方式（任选其一）：
--   mysql -h 127.0.0.1 -P 3306 -u <user> -p ai-agent-station < docs/sql/user-account-foundation.sql
--   或在数据库客户端中整体执行本文件。

CREATE TABLE IF NOT EXISTS user_account (
    user_id VARCHAR(64) NOT NULL COMMENT '用户 ID',
    login_name VARCHAR(64) NOT NULL COMMENT '规范化登录名：去除首尾空白并转小写',
    password_hash VARCHAR(100) NOT NULL COMMENT 'BCrypt 单向密码哈希',
    nickname VARCHAR(64) NOT NULL COMMENT '昵称',
    role VARCHAR(16) NOT NULL DEFAULT 'USER' COMMENT '角色：USER、ADMIN',
    status VARCHAR(16) NOT NULL DEFAULT 'ENABLED' COMMENT '状态：ENABLED、DISABLED',
    last_login_at DATETIME(3) NULL COMMENT '最近一次登录成功时间',
    deleted TINYINT NOT NULL DEFAULT 0 COMMENT '软删除标记：0 正常、1 已删除',
    create_time DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
    update_time DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间',
    PRIMARY KEY (user_id),
    UNIQUE KEY uk_user_account_login_name (login_name),
    KEY idx_user_account_role (role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='用户账号';

CREATE TABLE IF NOT EXISTS user_auth_session (
    session_id VARCHAR(64) NOT NULL COMMENT '刷新会话 ID，访问令牌的 sid 声明指向它',
    user_id VARCHAR(64) NOT NULL COMMENT '所属用户 ID',
    refresh_token_hash CHAR(64) NOT NULL COMMENT '刷新令牌 SHA-256 摘要，明文不落库',
    device_name VARCHAR(128) NULL COMMENT '客户端自报设备名',
    ip VARCHAR(64) NULL COMMENT '登录或最近刷新时的客户端 IP',
    user_agent VARCHAR(512) NULL COMMENT '登录或最近刷新时的 User-Agent',
    expires_at DATETIME(3) NOT NULL COMMENT '滑动过期时间，每次刷新延后 30 天',
    absolute_expires_at DATETIME(3) NOT NULL COMMENT '绝对过期上限，创建后 365 天不再延长',
    created_at DATETIME(3) NOT NULL COMMENT '会话创建时间',
    last_seen_at DATETIME(3) NOT NULL COMMENT '最近一次刷新时间',
    revoked_at DATETIME(3) NULL COMMENT '吊销时间；非空表示会话已失效',
    PRIMARY KEY (session_id),
    UNIQUE KEY uk_user_auth_session_refresh_hash (refresh_token_hash),
    KEY idx_user_auth_session_user (user_id, created_at),
    KEY idx_user_auth_session_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='用户刷新会话';

-- conversation_file_session.user_id
SET @ddl := IF(
    (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'conversation_file_session' AND COLUMN_NAME = 'user_id') = 0,
    'ALTER TABLE conversation_file_session ADD COLUMN user_id VARCHAR(64) NULL COMMENT ''所属用户 ID；空表示身份接入前的历史数据'' AFTER session_id',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl := IF(
    (SELECT COUNT(*) FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'conversation_file_session' AND INDEX_NAME = 'idx_conversation_file_session_user') = 0,
    'ALTER TABLE conversation_file_session ADD KEY idx_conversation_file_session_user (user_id, created_at)',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ai_agent_desktop_control.user_id
SET @ddl := IF(
    (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_agent_desktop_control' AND COLUMN_NAME = 'user_id') = 0,
    'ALTER TABLE ai_agent_desktop_control ADD COLUMN user_id VARCHAR(64) NULL COMMENT ''所属用户 ID；空表示身份接入前的历史数据'' AFTER session_id',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl := IF(
    (SELECT COUNT(*) FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_agent_desktop_control' AND INDEX_NAME = 'idx_desktop_control_user') = 0,
    'ALTER TABLE ai_agent_desktop_control ADD KEY idx_desktop_control_user (user_id, create_time)',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ai_agent_kernel_browser_session.user_id
SET @ddl := IF(
    (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_agent_kernel_browser_session' AND COLUMN_NAME = 'user_id') = 0,
    'ALTER TABLE ai_agent_kernel_browser_session ADD COLUMN user_id VARCHAR(64) NULL COMMENT ''所属用户 ID；空表示身份接入前的历史数据'' AFTER owner_key',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl := IF(
    (SELECT COUNT(*) FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_agent_kernel_browser_session' AND INDEX_NAME = 'idx_kernel_browser_user') = 0,
    'ALTER TABLE ai_agent_kernel_browser_session ADD KEY idx_kernel_browser_user (user_id)',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- session_ledger.user_id（PO 与 Mapper 已预留字段，这里补齐列与索引）
SET @ddl := IF(
    (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'session_ledger' AND COLUMN_NAME = 'user_id') = 0,
    'ALTER TABLE session_ledger ADD COLUMN user_id VARCHAR(64) NULL COMMENT ''所属用户 ID；空表示身份接入前的历史数据'' AFTER tenant_id',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl := IF(
    (SELECT COUNT(*) FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'session_ledger' AND INDEX_NAME = 'idx_session_ledger_user_active') = 0,
    'ALTER TABLE session_ledger ADD KEY idx_session_ledger_user_active (user_id, last_active_at)',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- run_ledger.user_id
SET @ddl := IF(
    (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'run_ledger' AND COLUMN_NAME = 'user_id') = 0,
    'ALTER TABLE run_ledger ADD COLUMN user_id VARCHAR(64) NULL COMMENT ''所属用户 ID；空表示身份接入前的历史数据'' AFTER tenant_id',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl := IF(
    (SELECT COUNT(*) FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'run_ledger' AND INDEX_NAME = 'idx_run_ledger_user_session') = 0,
    'ALTER TABLE run_ledger ADD KEY idx_run_ledger_user_session (user_id, session_id)',
    'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 回滚（手工执行，确认无新数据依赖后）：
-- DROP TABLE IF EXISTS user_auth_session;
-- DROP TABLE IF EXISTS user_account;
-- ALTER TABLE session_ledger DROP KEY idx_session_ledger_user_active, DROP COLUMN user_id;
-- ALTER TABLE run_ledger DROP KEY idx_run_ledger_user_session, DROP COLUMN user_id;
-- ALTER TABLE conversation_file_session DROP KEY idx_conversation_file_session_user, DROP COLUMN user_id;
-- ALTER TABLE ai_agent_desktop_control DROP KEY idx_desktop_control_user, DROP COLUMN user_id;
-- ALTER TABLE ai_agent_kernel_browser_session DROP KEY idx_kernel_browser_user, DROP COLUMN user_id;
