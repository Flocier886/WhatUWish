-- 生产 fresh 初始化用：幂等补齐 session_ledger.archived_at。
-- whatuwish-schema.sql 已包含 lifecycle 列（pinned/archived/deleted_at）但尚无 archived_at；
-- MySQL 8 不支持 ADD COLUMN IF NOT EXISTS，这里通过 information_schema 判断后动态执行，
-- 避免 schema 以后包含该列时因 ERROR 1060 导致 MySQL 初始化失败。
SET @archived_at_exists = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'session_ledger'
      AND COLUMN_NAME = 'archived_at'
);
SET @archived_at_sql = IF(
    @archived_at_exists = 0,
    'ALTER TABLE session_ledger ADD COLUMN archived_at DATETIME NULL COMMENT ''归档时间；未归档为空''',
    'SELECT 1'
);
PREPARE archived_at_stmt FROM @archived_at_sql;
EXECUTE archived_at_stmt;
DEALLOCATE PREPARE archived_at_stmt;
