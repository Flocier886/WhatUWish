-- T-20261203-35：全局产物库/文件库查询索引（只新增索引，不执行数据变更）。
-- 执行前确认 artifact_ledger / conversation_file 已存在；本文件不在共享库自动执行。
-- 回滚：DROP INDEX idx_artifact_library_page ON artifact_ledger;
--       DROP INDEX idx_conversation_file_library_page ON conversation_file;

-- 产物列表固定 deleted=0 + create_time DESC, artifact_id DESC。
CREATE INDEX idx_artifact_library_page
    ON artifact_ledger (deleted, create_time, artifact_id);

-- 文件列表固定 status != 'REMOVED' + created_at DESC, file_id DESC；
-- 现有 idx_conversation_file_session 以 session_id 开头，跨会话全局查询无法命中排序。
CREATE INDEX idx_conversation_file_library_page
    ON conversation_file (created_at, file_id);
