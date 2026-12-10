-- T-20261210-87 AskUser 多问题（1–4 题 / 多选 / 其他）
-- 只提交文件，不自动执行；执行 DDL 需用户或 product-lead 明确同意。
-- 仅新增列，保留旧 question/options_json/answer_option_id/answer_text 以兼容旧 replay 与旧客户端。
-- 注意：MySQL 不支持 ADD COLUMN IF NOT EXISTS，请勿重复执行；回滚需人工 DROP COLUMN。

ALTER TABLE run_user_input_request
    ADD COLUMN questions_json TEXT NULL COMMENT '规范问题数组 [{id,header,question,options,multiSelect,allowOther}]；旧记录为空'
        AFTER options_json,
    ADD COLUMN answers_json TEXT NULL COMMENT '多题回答 [{questionId,optionIds,text}]；旧单题回答为空'
        AFTER answer_text;
