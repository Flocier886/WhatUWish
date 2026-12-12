-- S2 observability: LLM invocation usage/cache/retry columns.
-- Idempotent: each column is only added when it does not exist.
-- Existing rows keep NULL, which the application renders as NOT_SUPPORTED/UNKNOWN
-- instead of inventing 0% cache hit rate.

SET @ledger_schema = DATABASE();

-- 1. Usage details
SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'cached_prompt_tokens'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN cached_prompt_tokens INT NULL COMMENT ''provider-reported cached prompt tokens; NULL = gateway did not report'' AFTER total_tokens'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'prompt_text_tokens'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN prompt_text_tokens INT NULL COMMENT ''prompt text tokens; NULL when not exposed by gateway/framework'' AFTER cached_prompt_tokens'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'prompt_audio_tokens'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN prompt_audio_tokens INT NULL COMMENT ''prompt audio tokens; NULL when not exposed'' AFTER prompt_text_tokens'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'prompt_image_tokens'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN prompt_image_tokens INT NULL COMMENT ''prompt image tokens; NULL when not exposed'' AFTER prompt_audio_tokens'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'completion_text_tokens'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN completion_text_tokens INT NULL COMMENT ''completion text tokens; NULL when not exposed'' AFTER prompt_image_tokens'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'completion_audio_tokens'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN completion_audio_tokens INT NULL COMMENT ''completion audio tokens; NULL when not exposed'' AFTER completion_text_tokens'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'reasoning_tokens'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN reasoning_tokens INT NULL COMMENT ''provider-reported reasoning tokens; NULL when not reported'' AFTER completion_audio_tokens'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

-- 2. Cache / prompt observability
SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'cache_status'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN cache_status VARCHAR(32) NULL COMMENT ''REPORTED / NOT_SUPPORTED / UNKNOWN; NOT_SUPPORTED means gateway omitted cached tokens'' AFTER reasoning_tokens'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'system_fingerprint'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN system_fingerprint VARCHAR(128) NULL COMMENT ''provider system_fingerprint when exposed'' AFTER cache_status'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'est_prompt_tokens'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN est_prompt_tokens INT NULL COMMENT ''reserved estimate; NULL = no estimate produced'' AFTER system_fingerprint'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'est_total_tokens'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN est_total_tokens INT NULL COMMENT ''reserved estimate; NULL = no estimate produced'' AFTER est_prompt_tokens'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'max_tokens'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN max_tokens INT NULL COMMENT ''configured model context window; not inferred from provider response'' AFTER est_total_tokens'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

-- 3. Failure visibility
SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'error_code'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN error_code VARCHAR(64) NULL COMMENT ''stable error code for failed invocation'' AFTER status'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

SELECT IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = @ledger_schema AND table_name = 'llm_invocation_ledger'
             AND column_name = 'error_message'),
    'SELECT 1',
    'ALTER TABLE llm_invocation_ledger ADD COLUMN error_message VARCHAR(1024) NULL COMMENT ''sanitized user-facing error message'' AFTER error_code'
) INTO @ledger_sql;
PREPARE ledger_statement FROM @ledger_sql;
EXECUTE ledger_statement;
DEALLOCATE PREPARE ledger_statement;

-- Backfill cache_status only for rows that already have cached detail.
UPDATE llm_invocation_ledger
SET cache_status = 'REPORTED'
WHERE cache_status IS NULL AND cached_prompt_tokens IS NOT NULL;
