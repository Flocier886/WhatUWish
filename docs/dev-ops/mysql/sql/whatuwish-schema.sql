-- WhatUWish 完整数据库初始化脚本（T-20261216-270）
-- 覆盖当前应用全部表结构：34 张应用表 + 3 张 archetype 基础表（共 37 张）。
-- 仅包含 DDL，不含业务数据、配置种子、密钥/密码/API Key/真实用户数据，也不含 INSERT/UPDATE/DELETE。
--
-- 使用方式（脚本不写死 schema 名，不执行 USE / CREATE DATABASE；由调用方选择目标 schema）：
--   1) 新建独立临时 schema（禁止直接写共享 dev schema）：
--        CREATE DATABASE `whatuwish_t<id>` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
--   2) 在将执行导入/启动应用的同一 shell 中证明目标 schema：
--        mysql ... <target_schema> -N -B -e "SELECT DATABASE();"   # 必须精确等于目标 schema
--   3) 导入本脚本（显式 utf8mb4，避免中文注释乱码）：
--        mysql --default-character-set=utf8mb4 ... <target_schema> < docs/dev-ops/mysql/sql/whatuwish-schema.sql
--   4) 配置表（ai_agent / ai_client* 等）导入后为空；模型/客户端配置需在本地私有环境通过
--      应用管理/界面或仓库外非敏感种子另行准备，禁止从共享 dev 复制业务数据或密钥。
--
-- 幂等 / 重复导入语义：
--   - 所有建表均为 CREATE TABLE IF NOT EXISTS；不包含 DROP DATABASE / USE / DROP TABLE；
--   - fresh schema 首次导入得到完整结构；
--   - 对已有 schema 重复导入是安全的 no-op：不删除/覆盖数据，也不修改已存在表结构；
--     已有库的结构演进请使用 docs/sql/ 下对应迁移脚本；
--   - 导入前关闭 FOREIGN_KEY_CHECKS、结束后恢复，以解除建表顺序依赖。
--
-- 生成依据：共享 dev 只读 SHOW CREATE TABLE 结构 + docs/sql/ 迁移汇总（2026-12-16），
-- 已剔除 AUTO_INCREMENT 计数器值与任何数据行。employee 三表仅保留 DDL（无示例数据）。

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ---------------------------- ai_agent ----------------------------
CREATE TABLE IF NOT EXISTS `ai_agent` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  `agent_id` varchar(64) NOT NULL COMMENT '智能体ID',
  `agent_name` varchar(50) NOT NULL COMMENT '智能体名称',
  `description` varchar(255) DEFAULT NULL COMMENT '描述',
  `channel` varchar(32) DEFAULT NULL COMMENT '渠道类型(agent，chat_stream)',
  `strategy` varchar(64) DEFAULT NULL COMMENT '执行策略(auto、flow)',
  `status` tinyint(1) DEFAULT '1' COMMENT '状态(0:禁用,1:启用)',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_agent_id` (`agent_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='AI智能体配置表';

-- ---------------------------- ai_agent_desktop_control ----------------------------
CREATE TABLE IF NOT EXISTS `ai_agent_desktop_control` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `control_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `session_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '所属用户 ID；空表示身份接入前的历史数据',
  `owner_key` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_run_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_request_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `tool_invocation_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `tool_call_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `reason` varchar(1024) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `stream_url` varchar(2048) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `hold_until` double NOT NULL,
  `status` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'PENDING',
  `resume_request_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `resume_run_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `agent_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `max_step` int DEFAULT NULL,
  `create_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `update_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_desktop_control_id` (`control_id`),
  UNIQUE KEY `uk_desktop_control_resume` (`resume_request_id`),
  KEY `idx_desktop_control_session` (`session_id`,`create_time`),
  KEY `idx_desktop_control_run` (`source_run_id`),
  KEY `idx_desktop_control_user` (`user_id`,`create_time`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------- ai_agent_draw_config ----------------------------
CREATE TABLE IF NOT EXISTS `ai_agent_draw_config` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  `config_id` varchar(64) NOT NULL COMMENT '配置ID（唯一标识）',
  `config_name` varchar(100) NOT NULL COMMENT '配置名称',
  `description` varchar(500) DEFAULT NULL COMMENT '配置描述',
  `agent_id` varchar(64) DEFAULT NULL COMMENT '关联的智能体ID（来自ai_agent表）',
  `config_data` longtext NOT NULL COMMENT '完整的拖拉拽配置JSON数据（包含nodes和edges）',
  `version` int DEFAULT '1' COMMENT '配置版本号',
  `status` tinyint(1) DEFAULT '1' COMMENT '状态(0:禁用,1:启用)',
  `create_by` varchar(64) DEFAULT NULL COMMENT '创建人',
  `update_by` varchar(64) DEFAULT NULL COMMENT '更新人',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_config_id` (`config_id`),
  KEY `idx_agent_id` (`agent_id`),
  KEY `idx_config_name` (`config_name`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='AI智能体拖拉拽配置主表';

-- ---------------------------- ai_agent_flow_config ----------------------------
CREATE TABLE IF NOT EXISTS `ai_agent_flow_config` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  `agent_id` varchar(64) NOT NULL COMMENT '智能体ID',
  `client_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL COMMENT '客户端ID',
  `client_name` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci DEFAULT NULL COMMENT '客户端名称',
  `client_type` varchar(64) DEFAULT NULL COMMENT '客户端类型',
  `sequence` int NOT NULL COMMENT '序列号(执行顺序)',
  `step_prompt` text CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci COMMENT '步骤提示词',
  `status` int DEFAULT '1' COMMENT '状态；0无效，1有效',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_agent_client_seq` (`agent_id`,`client_id`,`sequence`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='智能体-客户端关联表';

-- ---------------------------- ai_agent_kernel_browser_session ----------------------------
CREATE TABLE IF NOT EXISTS `ai_agent_kernel_browser_session` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `owner_key` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '稳定浏览器 owner；本地开发阶段为服务端单用户标识',
  `user_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '所属用户 ID；空表示身份接入前的历史数据',
  `kernel_session_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Kernel browser session_id',
  `kernel_browser_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '稳定 Kernel browser name',
  `last_used_at` datetime NOT NULL COMMENT '最近一次成功取得 CDP endpoint 的时间',
  `create_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `update_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_kernel_browser_owner` (`owner_key`),
  UNIQUE KEY `uk_kernel_browser_session` (`kernel_session_id`),
  UNIQUE KEY `uk_kernel_browser_name` (`kernel_browser_name`),
  KEY `idx_kernel_browser_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='浏览器 owner 与 Kernel 外部资源映射';

-- ---------------------------- ai_agent_task_schedule ----------------------------
CREATE TABLE IF NOT EXISTS `ai_agent_task_schedule` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  `agent_id` bigint NOT NULL COMMENT '智能体ID',
  `task_name` varchar(64) DEFAULT NULL COMMENT '任务名称',
  `description` varchar(255) DEFAULT NULL COMMENT '任务描述',
  `cron_expression` varchar(50) NOT NULL COMMENT '时间表达式(如: 0/3 * * * * *)',
  `task_param` text COMMENT '任务入参配置(JSON格式)',
  `status` tinyint(1) DEFAULT '1' COMMENT '状态(0:无效,1:有效)',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_agent_id` (`agent_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='智能体任务调度配置表';

-- ---------------------------- ai_agent_working_memory_compaction ----------------------------
CREATE TABLE IF NOT EXISTS `ai_agent_working_memory_compaction` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '压缩审计记录主键',
  `session_id` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '所属会话标识',
  `trigger_request_id` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '触发本次压缩检查的 ReAct 请求标识',
  `compact_request_id` varchar(128) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '成功写入的新压缩轮次请求标识；失败时为空',
  `strategy` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '实际压缩策略，如 micro-only、full-llm、local-fallback',
  `status` tinyint NOT NULL DEFAULT '1' COMMENT '压缩持久化状态：1 成功，2 失败',
  `before_tokens` int NOT NULL DEFAULT '0' COMMENT '压缩前含 SYSTEM 与工具描述的 token 估算值',
  `after_tokens` int NOT NULL DEFAULT '0' COMMENT '压缩后消息部分的 token 估算值',
  `before_message_count` int NOT NULL DEFAULT '0' COMMENT '压缩前工作记忆消息数量',
  `after_message_count` int NOT NULL DEFAULT '0' COMMENT '压缩后工作记忆消息数量',
  `threshold_tokens` int NOT NULL DEFAULT '0' COMMENT '本次压缩使用的触发阈值',
  `summary_text` mediumtext COLLATE utf8mb4_unicode_ci COMMENT '摘要模型或本地降级生成的历史摘要',
  `before_messages_json` mediumtext COLLATE utf8mb4_unicode_ci COMMENT '压缩前消息的限长审计快照 JSON',
  `after_messages_json` mediumtext COLLATE utf8mb4_unicode_ci COMMENT '压缩后消息的限长审计快照 JSON',
  `error_message` varchar(1024) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '压缩或投影写入失败的截断错误信息',
  `create_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '记录创建时间',
  `update_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '记录更新时间',
  `deleted` tinyint(1) NOT NULL DEFAULT '0' COMMENT '软删除标记：0 未删除，1 已删除',
  PRIMARY KEY (`id`),
  KEY `idx_wm_compaction_session` (`session_id`,`deleted`,`id` DESC),
  KEY `idx_wm_compaction_trigger` (`trigger_request_id`,`deleted`),
  KEY `idx_wm_compaction_strategy` (`session_id`,`strategy`,`deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='会话工作记忆压缩审计；保留策略、前后统计和受限快照';

-- ---------------------------- ai_agent_working_memory_message ----------------------------
CREATE TABLE IF NOT EXISTS `ai_agent_working_memory_message` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '工作记忆消息主键',
  `session_id` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '所属会话标识',
  `memory_scope` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'main' COMMENT '记忆作用域，当前主 ReAct 固定为 main',
  `turn_id` bigint NOT NULL COMMENT '所属工作记忆轮次主键',
  `request_id` varchar(128) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '写入该消息的轮次请求标识',
  `origin_message_key` varchar(192) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '原始消息的稳定来源键，压缩重投影时用于追溯',
  `run_id` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '消息所属运行标识；压缩重投影时可为空',
  `seq_no` int NOT NULL COMMENT '同一轮次内的消息顺序号，从 0 开始',
  `role` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '模型消息角色：USER、ASSISTANT、TOOL 或 SYSTEM',
  `content` mediumtext COLLATE utf8mb4_unicode_ci COMMENT '下一次模型决策可见的消息正文',
  `reasoning_content` mediumtext COLLATE utf8mb4_unicode_ci COMMENT '预留的模型推理正文兼容字段，当前不写入',
  `tool_call_id` varchar(128) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'TOOL 消息对应的 ASSISTANT 工具调用标识',
  `tool_calls_json` json DEFAULT NULL COMMENT 'ASSISTANT 发起的工具调用数组 JSON',
  `base64_image` mediumtext COLLATE utf8mb4_unicode_ci COMMENT '预留的图片消息兼容字段，当前不写入',
  `message_kind` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '消息用途分类，如 query、assistant、tool_observation、system_note',
  `visibility` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ALL' COMMENT '消息可见范围，当前统一为 ALL',
  `token_estimate` int NOT NULL DEFAULT '0' COMMENT '单条消息的粗略 token 估算值',
  `create_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '记录创建时间',
  `update_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '记录更新时间',
  `deleted` tinyint(1) NOT NULL DEFAULT '0' COMMENT '软删除标记：0 未删除，1 已删除',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wm_msg_turn_seq` (`turn_id`,`seq_no`,`deleted`),
  KEY `idx_wm_msg_session_seq` (`session_id`,`deleted`,`turn_id`,`seq_no`),
  KEY `idx_wm_msg_session_scope` (`session_id`,`memory_scope`,`deleted`,`turn_id`,`seq_no`),
  KEY `idx_wm_msg_request` (`request_id`,`deleted`,`seq_no`),
  KEY `idx_wm_msg_origin` (`session_id`,`origin_message_key`,`deleted`),
  KEY `idx_wm_msg_visibility` (`session_id`,`visibility`,`deleted`),
  FULLTEXT KEY `ft_wm_msg_content` (`content`) /*!50100 WITH PARSER `ngram` */ 
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='会话工作记忆消息；保存主 ReAct 可续接的原生角色、正文和工具调用';

-- ---------------------------- ai_agent_working_memory_turn ----------------------------
CREATE TABLE IF NOT EXISTS `ai_agent_working_memory_turn` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '工作记忆轮次主键',
  `session_id` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '所属会话标识',
  `memory_scope` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'main' COMMENT '记忆作用域，当前主 ReAct 固定为 main',
  `request_id` varchar(128) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '产生本轮消息的请求标识；压缩轮次使用独立标识',
  `run_id` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '所属运行标识；运行中压缩轮次可为空',
  `turn_seq` int NOT NULL COMMENT '同一会话及作用域内的轮次顺序号',
  `entry_agent` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '写入入口，当前为 react 或 compaction',
  `status` tinyint NOT NULL DEFAULT '1' COMMENT '轮次状态：0 构建中，1 可注入，2 已被压缩投影替代',
  `schema_version` int NOT NULL DEFAULT '1' COMMENT '工作记忆投影结构版本',
  `message_count` int NOT NULL DEFAULT '0' COMMENT '本轮持久化的消息数量',
  `token_estimate` int NOT NULL DEFAULT '0' COMMENT '本轮消息的粗略 token 估算值',
  `started_at` datetime(3) DEFAULT NULL COMMENT '轮次开始写入时间',
  `finished_at` datetime(3) DEFAULT NULL COMMENT '轮次完成写入时间',
  `create_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '记录创建时间',
  `update_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '记录更新时间',
  `deleted` tinyint(1) NOT NULL DEFAULT '0' COMMENT '软删除标记：0 未删除，1 已删除',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wm_turn_request` (`request_id`,`deleted`),
  UNIQUE KEY `uk_wm_turn_session_scope_seq` (`session_id`,`memory_scope`,`turn_seq`,`deleted`),
  KEY `idx_wm_turn_session` (`session_id`,`deleted`,`turn_seq` DESC),
  KEY `idx_wm_turn_session_scope` (`session_id`,`memory_scope`,`deleted`,`turn_seq` DESC),
  KEY `idx_wm_turn_run` (`run_id`,`deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='会话工作记忆轮次；READY 组成当前可注入投影，INVALID 保留压缩前历史';

-- ---------------------------- ai_client ----------------------------
CREATE TABLE IF NOT EXISTS `ai_client` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  `client_id` varchar(64) NOT NULL COMMENT '客户端ID',
  `client_name` varchar(50) NOT NULL COMMENT '客户端名称',
  `description` varchar(1024) DEFAULT NULL COMMENT '描述',
  `status` tinyint(1) DEFAULT '1' COMMENT '状态(0:禁用,1:启用)',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `client_id` (`client_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='AI客户端配置表';

-- ---------------------------- ai_client_advisor ----------------------------
CREATE TABLE IF NOT EXISTS `ai_client_advisor` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  `advisor_id` varchar(64) NOT NULL COMMENT '顾问ID',
  `advisor_name` varchar(50) NOT NULL COMMENT '顾问名称',
  `advisor_type` varchar(50) NOT NULL COMMENT '顾问类型(PromptChatMemory/RagAnswer/SimpleLoggerAdvisor等)',
  `order_num` int DEFAULT '0' COMMENT '顺序号',
  `ext_param` varchar(2048) DEFAULT NULL COMMENT '扩展参数配置，json 记录',
  `status` tinyint(1) DEFAULT '1' COMMENT '状态(0:禁用,1:启用)',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_advisor_id` (`advisor_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='顾问配置表';

-- ---------------------------- ai_client_api ----------------------------
CREATE TABLE IF NOT EXISTS `ai_client_api` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '自增主键ID',
  `api_id` varchar(64) NOT NULL COMMENT '全局唯一配置ID',
  `base_url` varchar(255) NOT NULL COMMENT 'API基础URL',
  `api_key` varchar(255) NOT NULL COMMENT 'API密钥',
  `completions_path` varchar(255) NOT NULL COMMENT '补全API路径',
  `embeddings_path` varchar(255) NOT NULL COMMENT '嵌入API路径',
  `status` tinyint NOT NULL DEFAULT '1' COMMENT '状态：0-禁用，1-启用',
  `create_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_api_id` (`api_id`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='OpenAI API配置表';

-- ---------------------------- ai_client_config ----------------------------
CREATE TABLE IF NOT EXISTS `ai_client_config` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  `source_type` varchar(32) NOT NULL COMMENT '源类型（model、client）',
  `source_id` varchar(64) NOT NULL COMMENT '源ID（如 chatModelId、chatClientId 等）',
  `target_type` varchar(32) NOT NULL COMMENT '目标类型（model、client）',
  `target_id` varchar(64) NOT NULL COMMENT '目标ID（如 openAiApiId、chatModelId、systemPromptId、advisorId 等）',
  `ext_param` varchar(1024) DEFAULT NULL COMMENT '扩展参数（JSON格式）',
  `status` tinyint(1) DEFAULT '1' COMMENT '状态(0:禁用,1:启用)',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_source_id` (`source_id`),
  KEY `idx_target_id` (`target_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='AI客户端统一关联配置表';

-- ---------------------------- ai_client_model ----------------------------
CREATE TABLE IF NOT EXISTS `ai_client_model` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '自增主键ID',
  `model_id` varchar(64) NOT NULL COMMENT '全局唯一模型ID',
  `api_id` varchar(64) NOT NULL COMMENT '关联的API配置ID',
  `model_name` varchar(64) NOT NULL COMMENT '模型名称',
  `model_type` varchar(32) NOT NULL COMMENT '模型类型：openai、deepseek、claude',
  `status` tinyint NOT NULL DEFAULT '1' COMMENT '状态：0-禁用，1-启用',
  `create_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_model_id` (`model_id`),
  KEY `idx_api_config_id` (`api_id`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='聊天模型配置表';

-- ---------------------------- ai_client_rag_order ----------------------------
CREATE TABLE IF NOT EXISTS `ai_client_rag_order` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  `rag_id` varchar(50) NOT NULL COMMENT '知识库ID',
  `rag_name` varchar(50) NOT NULL COMMENT '知识库名称',
  `knowledge_tag` varchar(50) NOT NULL COMMENT '知识标签',
  `status` tinyint(1) DEFAULT '1' COMMENT '状态(0:禁用,1:启用)',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_rag_id` (`rag_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='知识库配置表';

-- ---------------------------- ai_client_system_prompt ----------------------------
CREATE TABLE IF NOT EXISTS `ai_client_system_prompt` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  `prompt_id` varchar(64) NOT NULL COMMENT '提示词ID',
  `prompt_name` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL COMMENT '提示词名称',
  `prompt_content` text NOT NULL COMMENT '提示词内容',
  `description` varchar(1024) DEFAULT NULL COMMENT '描述',
  `status` tinyint(1) DEFAULT '1' COMMENT '状态(0:禁用,1:启用)',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_prompt_id` (`prompt_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='系统提示词配置表';

-- ---------------------------- ai_client_tool_mcp ----------------------------
CREATE TABLE IF NOT EXISTS `ai_client_tool_mcp` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  `mcp_id` varchar(64) NOT NULL COMMENT 'MCP名称',
  `mcp_name` varchar(50) NOT NULL COMMENT 'MCP名称',
  `transport_type` varchar(20) NOT NULL COMMENT '传输类型(sse/stdio)',
  `transport_config` varchar(1024) DEFAULT NULL COMMENT '传输配置(sse/stdio)',
  `request_timeout` int DEFAULT '180' COMMENT '请求超时时间(分钟)',
  `status` tinyint(1) DEFAULT '1' COMMENT '状态(0:禁用,1:启用)',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_mcp_id` (`mcp_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='MCP客户端配置表';

-- ---------------------------- artifact_ledger ----------------------------
CREATE TABLE IF NOT EXISTS `artifact_ledger` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键',
  `artifact_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '产物唯一标识',
  `run_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '所属 run 标识',
  `session_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '所属会话标识',
  `request_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '请求标识',
  `trace_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '链路追踪标识',
  `tool_invocation_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '产物来源工具调用记录编号',
  `tool_call_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '模型或运行时工具调用编号',
  `artifact_role` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '产物角色：输入、输出或中间产物',
  `visibility` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '产物可见性：可见或内部使用',
  `source_type` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '来源类型',
  `source_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '来源标识',
  `source_name` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '来源展示名称，例如工具名或技能名',
  `artifact_type` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '产物类型',
  `artifact_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '产物名称',
  `file_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '产物文件名',
  `storage_type` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '存储类型',
  `storage_ref` varchar(512) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '存储引用',
  `storage_key` varchar(512) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '稳定存储标识',
  `download_url` varchar(1024) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '下载地址',
  `preview_url` varchar(1024) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '预览地址',
  `content_summary` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT '内容摘要',
  `mime_type` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'MIME 类型',
  `size` bigint DEFAULT NULL COMMENT '大小',
  `file_size` bigint DEFAULT NULL COMMENT '文件字节数',
  `file_hash` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '文件内容哈希',
  `metadata_json` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT '产物原生元数据文本',
  `deleted` tinyint NOT NULL DEFAULT '0' COMMENT '软删除标记，0 未删除，1 已删除',
  `deleted_at` datetime DEFAULT NULL COMMENT '软删除时间',
  `idempotency_key` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '幂等键',
  `ext_json` json DEFAULT NULL COMMENT '扩展字段',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_artifact_ledger_artifact_id` (`artifact_id`),
  UNIQUE KEY `uk_artifact_ledger_idempotency_key` (`idempotency_key`),
  KEY `idx_artifact_ledger_run_id` (`run_id`),
  KEY `idx_artifact_ledger_session_id` (`session_id`),
  KEY `idx_artifact_ledger_request_id` (`request_id`),
  KEY `idx_artifact_ledger_trace_id` (`trace_id`),
  KEY `idx_artifact_ledger_source_type_source_id` (`source_type`,`source_id`),
  KEY `idx_artifact_ledger_artifact_type` (`artifact_type`),
  KEY `idx_artifact_tool_invocation_id` (`tool_invocation_id`),
  KEY `idx_artifact_run_tool_call` (`run_id`,`tool_call_id`),
  KEY `idx_artifact_request_tool_call` (`request_id`,`tool_call_id`),
  KEY `idx_artifact_deleted` (`deleted`),
  KEY `idx_artifact_library_page` (`deleted`,`create_time`,`artifact_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='产物账本表';

-- ---------------------------- conversation_file ----------------------------
CREATE TABLE IF NOT EXISTS `conversation_file` (
  `file_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '不可变文件身份，可跨 Run 复用',
  `session_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '所属文件会话 ID，上传时无需预先存在 Run',
  `display_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '净化后的用户文件展示名称，同名文件允许并存',
  `mime_type` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '经服务端内容校验后的文件 MIME 类型',
  `file_size` bigint NOT NULL COMMENT '上传文件原始字节数',
  `file_hash` char(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '原始字节 SHA-256 摘要，用于工作区物化校验',
  `storage_type` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '服务端内容存储类型，不向浏览器公开',
  `storage_key` varchar(512) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '服务端内容对象键，不向浏览器公开',
  `status` varchar(24) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'READY、UNAVAILABLE、REMOVED',
  `created_at` datetime(3) NOT NULL COMMENT '文件上传登记时间',
  `removed_at` datetime(3) DEFAULT NULL COMMENT '软移除时间；历史 Run 输入事实仍保留',
  PRIMARY KEY (`file_id`),
  KEY `idx_conversation_file_session` (`session_id`,`created_at`,`file_id`),
  KEY `idx_conversation_file_library_page` (`created_at`,`file_id`),
  CONSTRAINT `fk_conversation_file_session` FOREIGN KEY (`session_id`) REFERENCES `conversation_file_session` (`session_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='用户上传的不可变会话文件';

-- ---------------------------- conversation_file_session ----------------------------
CREATE TABLE IF NOT EXISTS `conversation_file_session` (
  `session_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '服务端签发的文件会话 ID',
  `user_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '所属用户 ID；空表示身份接入前的历史数据',
  `token_hash` char(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '随机访问令牌的 SHA-256，不保存明文',
  `active_file_count` int NOT NULL DEFAULT '0' COMMENT '已预留且未移除的文件名额',
  `created_at` datetime(3) NOT NULL COMMENT '文件会话创建时间',
  `expires_at` datetime(3) NOT NULL COMMENT '文件会话令牌过期时间',
  `deleted_at` datetime DEFAULT NULL COMMENT '随会话软删除',
  PRIMARY KEY (`session_id`),
  KEY `idx_conversation_file_session_user` (`user_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='会话文件授权范围';

-- ---------------------------- deep_search_execution ----------------------------
CREATE TABLE IF NOT EXISTS `deep_search_execution` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键',
  `deep_search_execution_id` varchar(64) NOT NULL COMMENT 'DeepSearch 专属执行记录标识',
  `tool_invocation_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '一对一关联的通用工具调用账本标识',
  `python_execution_id` varchar(160) DEFAULT NULL COMMENT 'Python SSE 执行关联标识',
  `run_id` varchar(64) DEFAULT NULL COMMENT '所属运行标识',
  `session_id` varchar(64) DEFAULT NULL COMMENT '所属会话标识',
  `request_id` varchar(128) DEFAULT NULL COMMENT '所属请求标识',
  `query_text` varchar(600) NOT NULL COMMENT 'DeepSearch 研究主题',
  `research_mode` varchar(32) NOT NULL COMMENT '研究深度模式',
  `status` varchar(32) NOT NULL COMMENT '当前或终态执行状态',
  `final_summary` varchar(1800) DEFAULT NULL COMMENT '受控终态研究摘要',
  `report_artifact_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '已登记的研究报告产物标识',
  `error_code` varchar(128) DEFAULT NULL COMMENT '受控执行错误码',
  `error_message` varchar(1200) DEFAULT NULL COMMENT '受控执行错误信息',
  `last_sequence_no` int NOT NULL DEFAULT '0' COMMENT '最后成功消费的上游事件序号',
  `last_upstream_event_id` varchar(80) DEFAULT NULL COMMENT '最后成功消费的上游事件标识',
  `schema_version` varchar(32) DEFAULT NULL COMMENT '最后消费的 Python 事件协议版本',
  `started_at` datetime NOT NULL COMMENT '专属执行开始时间',
  `finished_at` datetime DEFAULT NULL COMMENT '专属执行终态时间',
  `version_no` bigint NOT NULL DEFAULT '0' COMMENT '乐观并发控制版本',
  `create_time` datetime NOT NULL COMMENT '创建时间',
  `update_time` datetime NOT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_deep_search_execution_id` (`deep_search_execution_id`) COMMENT '专属执行记录唯一标识约束',
  UNIQUE KEY `uk_deep_search_tool_invocation` (`tool_invocation_id`) COMMENT '每个工具调用仅有一个 DeepSearch 专属执行记录',
  KEY `idx_deep_search_run` (`run_id`,`started_at`) COMMENT '按运行查询 DeepSearch 执行的索引',
  KEY `idx_deep_search_report_artifact` (`report_artifact_id`) COMMENT '按报告产物查询执行记录的索引',
  CONSTRAINT `fk_deep_search_report_artifact` FOREIGN KEY (`report_artifact_id`) REFERENCES `artifact_ledger` (`artifact_id`),
  CONSTRAINT `fk_deep_search_tool_invocation` FOREIGN KEY (`tool_invocation_id`) REFERENCES `tool_invocation_ledger` (`tool_invocation_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='DeepSearch 专属执行状态与终态投影';

-- ---------------------------- employee ----------------------------
CREATE TABLE IF NOT EXISTS `employee` (
  `id` int(11) unsigned NOT NULL AUTO_INCREMENT,
  `employee_number` varchar(16) NOT NULL DEFAULT '' COMMENT '雇员ID',
  `employee_name` varchar(32) NOT NULL DEFAULT '' COMMENT '雇员姓名',
  `employee_level` varchar(8) NOT NULL DEFAULT '' COMMENT '雇员级别',
  `employee_title` varchar(16) NOT NULL DEFAULT '' COMMENT '雇员岗位Title',
  `create_time` datetime NOT NULL COMMENT '创建时间',
  `update_time` datetime NOT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_employee_number` (`employee_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

-- ---------------------------- employee_salary ----------------------------
CREATE TABLE IF NOT EXISTS `employee_salary` (
  `id` int(11) unsigned NOT NULL AUTO_INCREMENT,
  `employee_number` varchar(16) NOT NULL DEFAULT '' COMMENT '雇员编号',
  `salary_total_amount` decimal(8,2) NOT NULL COMMENT '薪资总额',
  `salary_merit_amount` decimal(8,2) NOT NULL COMMENT '绩效工资',
  `salary_base_amount` decimal(8,2) NOT NULL COMMENT '基础工资',
  `create_time` datetime NOT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_employee_number` (`employee_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

-- ---------------------------- employee_salary_adjust ----------------------------
CREATE TABLE IF NOT EXISTS `employee_salary_adjust` (
  `id` int(11) unsigned NOT NULL AUTO_INCREMENT,
  `employee_number` varchar(16) NOT NULL DEFAULT '' COMMENT '雇员编号',
  `adjust_order_id` varchar(32) NOT NULL DEFAULT '' COMMENT '调薪单号',
  `adjust_total_amount` decimal(8,2) NOT NULL COMMENT '总额调薪',
  `adjust_base_amount` decimal(8,2) NOT NULL COMMENT '基础调薪',
  `adjust_merit_amount` decimal(8,2) NOT NULL COMMENT '绩效调薪',
  `create_time` datetime NOT NULL COMMENT '创建时间',
  `update_time` datetime NOT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_order_id` (`adjust_order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

-- ---------------------------- image_generation_execution ----------------------------
CREATE TABLE IF NOT EXISTS `image_generation_execution` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键',
  `image_generation_execution_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL COMMENT '图片生成专属执行记录标识',
  `execution_source` varchar(32) NOT NULL COMMENT '执行来源：AGENT_RUNTIME 或 WORKBENCH',
  `tool_invocation_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Runtime 一对一关联的通用工具调用账本标识；工作台执行为空',
  `python_execution_id` varchar(160) DEFAULT NULL COMMENT 'Python SSE 执行关联标识',
  `run_id` varchar(64) DEFAULT NULL COMMENT '所属运行标识',
  `session_id` varchar(64) DEFAULT NULL COMMENT '所属会话标识',
  `request_id` varchar(128) DEFAULT NULL COMMENT '所属请求标识',
  `generation_mode` varchar(32) NOT NULL COMMENT '生成模式：images 或 edits',
  `requested_size` varchar(32) DEFAULT NULL COMMENT '请求的图片尺寸',
  `requested_output_count` int NOT NULL DEFAULT '1' COMMENT '请求生成图片数量',
  `generated_output_count` int NOT NULL DEFAULT '0' COMMENT '已登记的输出 Artifact 数量',
  `reference_artifact_count` int NOT NULL DEFAULT '0' COMMENT '参考图片 Artifact 数量',
  `mask_artifact_count` int NOT NULL DEFAULT '0' COMMENT '遮罩图片 Artifact 数量',
  `used_fallback` tinyint NOT NULL DEFAULT '0' COMMENT '是否发生上游兼容接口降级',
  `status` varchar(32) NOT NULL COMMENT '当前或终态执行状态',
  `final_summary` varchar(1200) DEFAULT NULL COMMENT '受控终态摘要，不保存完整提示词',
  `error_code` varchar(128) DEFAULT NULL COMMENT '受控执行错误码',
  `error_message` varchar(1200) DEFAULT NULL COMMENT '受控执行错误信息',
  `started_at` datetime NOT NULL COMMENT '专属执行开始时间',
  `finished_at` datetime DEFAULT NULL COMMENT '专属执行终态时间',
  `version_no` bigint NOT NULL DEFAULT '0' COMMENT '乐观并发控制版本',
  `create_time` datetime NOT NULL COMMENT '创建时间',
  `update_time` datetime NOT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_image_generation_execution_id` (`image_generation_execution_id`) COMMENT '图片生成专属执行记录唯一标识约束',
  UNIQUE KEY `uk_image_generation_execution_tool_invocation` (`tool_invocation_id`) COMMENT '每个工具调用仅有一个图片生成专属执行记录',
  KEY `idx_image_generation_execution_run` (`run_id`,`started_at`) COMMENT '按运行查询图片生成执行的索引',
  KEY `idx_image_generation_execution_status_time` (`status`,`started_at`) COMMENT '按状态和开始时间查询的索引',
  KEY `idx_image_generation_execution_source_session_time` (`execution_source`,`session_id`,`started_at`,`image_generation_execution_id`) COMMENT '按来源、会话和时间分页查询图片执行的索引',
  CONSTRAINT `fk_image_generation_execution_tool_invocation` FOREIGN KEY (`tool_invocation_id`) REFERENCES `tool_invocation_ledger` (`tool_invocation_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='图片生成执行状态与终态投影';

-- ---------------------------- image_generation_execution_input_artifact ----------------------------
CREATE TABLE IF NOT EXISTS `image_generation_execution_input_artifact` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键',
  `image_generation_execution_id` varchar(64) NOT NULL COMMENT '关联的图片生成专属执行记录标识',
  `artifact_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '已授权输入 Artifact 标识',
  `input_role` varchar(32) NOT NULL COMMENT '输入角色：reference 或 mask',
  `input_order` int NOT NULL COMMENT '同一输入角色内稳定顺序，从零开始',
  `create_time` datetime NOT NULL COMMENT '创建时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_image_generation_input_role_order` (`image_generation_execution_id`,`input_role`,`input_order`) COMMENT '同一执行下角色顺序唯一约束',
  UNIQUE KEY `uk_image_generation_input_artifact_role` (`image_generation_execution_id`,`artifact_id`,`input_role`) COMMENT '同一执行下同角色 Artifact 不重复关联',
  KEY `idx_image_generation_input_artifact` (`artifact_id`) COMMENT '按输入 Artifact 查询被引用图片执行的索引',
  CONSTRAINT `fk_image_generation_input_artifact` FOREIGN KEY (`artifact_id`) REFERENCES `artifact_ledger` (`artifact_id`),
  CONSTRAINT `fk_image_generation_input_execution` FOREIGN KEY (`image_generation_execution_id`) REFERENCES `image_generation_execution` (`image_generation_execution_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='图片生成执行与参考图遮罩图 Artifact 的有序关联';

-- ---------------------------- llm_invocation_ledger ----------------------------
CREATE TABLE IF NOT EXISTS `llm_invocation_ledger` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键',
  `llm_invocation_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'LLM 调用唯一标识',
  `run_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '所属 run 标识',
  `session_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '所属会话标识',
  `request_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '请求标识',
  `trace_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '链路追踪标识',
  `step_no` int DEFAULT NULL COMMENT '步骤号',
  `provider` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '模型提供方',
  `model` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '模型名称',
  `scene` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '调用场景',
  `prompt_template_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Prompt 模板标识',
  `request_summary` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT '输入摘要',
  `request_payload_json` longtext COLLATE utf8mb4_unicode_ci COMMENT 'LLM 完整请求事实 JSON（非截断，敏感运行时字段已脱敏）',
  `response_summary` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT '输出摘要',
  `response_payload_json` longtext COLLATE utf8mb4_unicode_ci COMMENT 'LLM 完整响应事实 JSON（非截断，敏感运行时字段已脱敏）',
  `input_tokens` int DEFAULT NULL COMMENT '输入 token 数',
  `output_tokens` int DEFAULT NULL COMMENT '输出 token 数',
  `total_tokens` int DEFAULT NULL COMMENT '总 token 数',
  `cached_prompt_tokens` int DEFAULT NULL COMMENT 'provider-reported cached prompt tokens; NULL = gateway did not report',
  `prompt_text_tokens` int DEFAULT NULL COMMENT 'prompt text tokens; NULL when not exposed by gateway/framework',
  `prompt_audio_tokens` int DEFAULT NULL COMMENT 'prompt audio tokens; NULL when not exposed',
  `prompt_image_tokens` int DEFAULT NULL COMMENT 'prompt image tokens; NULL when not exposed',
  `completion_text_tokens` int DEFAULT NULL COMMENT 'completion text tokens; NULL when not exposed',
  `completion_audio_tokens` int DEFAULT NULL COMMENT 'completion audio tokens; NULL when not exposed',
  `reasoning_tokens` int DEFAULT NULL COMMENT 'provider-reported reasoning tokens; NULL when not reported',
  `cache_status` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'REPORTED / NOT_SUPPORTED / UNKNOWN; NOT_SUPPORTED means gateway omitted cached tokens',
  `system_fingerprint` varchar(128) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'provider system_fingerprint when exposed',
  `est_prompt_tokens` int DEFAULT NULL COMMENT 'reserved estimate; NULL = no estimate produced',
  `est_total_tokens` int DEFAULT NULL COMMENT 'reserved estimate; NULL = no estimate produced',
  `max_tokens` int DEFAULT NULL COMMENT 'configured model context window; not inferred from provider response',
  `latency_ms` bigint DEFAULT NULL COMMENT '耗时毫秒',
  `status` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '调用状态',
  `error_code` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'stable error code for failed invocation',
  `error_message` varchar(1024) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'sanitized user-facing error message',
  `artifact_ref` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '关联产物引用',
  `idempotency_key` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '幂等键',
  `ext_json` json DEFAULT NULL COMMENT '扩展字段',
  `started_at` datetime DEFAULT NULL COMMENT '开始时间',
  `finished_at` datetime DEFAULT NULL COMMENT '结束时间',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_llm_invocation_ledger_llm_invocation_id` (`llm_invocation_id`),
  UNIQUE KEY `uk_llm_invocation_ledger_idempotency_key` (`idempotency_key`),
  KEY `idx_llm_invocation_ledger_run_id` (`run_id`),
  KEY `idx_llm_invocation_ledger_session_id` (`session_id`),
  KEY `idx_llm_invocation_ledger_request_id` (`request_id`),
  KEY `idx_llm_invocation_ledger_trace_id` (`trace_id`),
  KEY `idx_llm_invocation_ledger_scene` (`scene`),
  KEY `idx_llm_invocation_ledger_started_at` (`started_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='LLM 调用账本表';

-- ---------------------------- memory_skill_review_execution ----------------------------
CREATE TABLE IF NOT EXISTS `memory_skill_review_execution` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '数据库自增主键',
  `review_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '后台复盘唯一标识',
  `session_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '来源主会话标识',
  `trigger_request_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '触发复盘的主请求标识',
  `trigger_run_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '触发复盘的主运行标识',
  `fork_request_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '后台复盘独立请求标识',
  `status` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '执行状态RUNNING成功SUCCESS失败FAILED跳过SKIPPED超时TIMEOUT',
  `skip_reason` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '同会话运行中或执行资源饱和等跳过原因',
  `success_turn_count` int NOT NULL DEFAULT '0' COMMENT '本进程内会话有效成功轮数',
  `snapshot_message_count` int NOT NULL DEFAULT '0' COMMENT '触发时ReAct快照消息数不含后置摘要',
  `max_steps` int NOT NULL COMMENT '复盘最大决策步数',
  `timeout_seconds` int NOT NULL COMMENT '复盘超时预算秒数',
  `duration_ms` bigint NOT NULL DEFAULT '0' COMMENT '复盘实际耗时毫秒数',
  `changed_file_count` int NOT NULL DEFAULT '0' COMMENT '实际变更不同文件总数不含相同内容重写',
  `changed_files_json` json DEFAULT NULL COMMENT '最多一百条包名包内路径及变更类型不含正文',
  `refresh_status` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '注册刷新状态NOT_NEEDED或SUCCESS或INVALID或FAILED',
  `validation_summary` varchar(2000) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '变更包注册核验摘要',
  `error_code` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '受控错误分类',
  `error_message` varchar(2000) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '限长错误说明不含完整模型响应',
  `create_time` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '记录创建时间',
  `update_time` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '记录最后更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_review_id` (`review_id`),
  KEY `idx_session_id` (`session_id`,`id`),
  KEY `idx_trigger_run` (`trigger_run_id`),
  KEY `idx_status_id` (`status`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='后台记忆Skill复盘执行记录独立于主Ledger';

-- ---------------------------- report_execution ----------------------------
CREATE TABLE IF NOT EXISTS `report_execution` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键',
  `report_execution_id` varchar(64) NOT NULL COMMENT 'Report 专属执行记录标识',
  `tool_invocation_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '一对一关联的通用工具调用账本标识',
  `python_execution_id` varchar(160) DEFAULT NULL COMMENT 'Python SSE 执行关联标识',
  `run_id` varchar(64) DEFAULT NULL COMMENT '所属运行标识',
  `session_id` varchar(64) DEFAULT NULL COMMENT '所属会话标识',
  `request_id` varchar(128) DEFAULT NULL COMMENT '所属请求标识',
  `task_summary` varchar(600) NOT NULL COMMENT '受控报告任务摘要，不保存完整 Prompt',
  `output_type` varchar(32) NOT NULL COMMENT '输出类型：markdown、html 或 ppt',
  `output_file_name` varchar(255) NOT NULL COMMENT '请求的输出文件名',
  `status` varchar(32) NOT NULL COMMENT '当前或终态执行状态',
  `input_artifact_count` int NOT NULL DEFAULT '0' COMMENT '已解析输入 Artifact 数量',
  `output_artifact_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '已登记的最终输出 Artifact 标识',
  `final_summary` varchar(1800) DEFAULT NULL COMMENT '受控终态报告摘要',
  `error_code` varchar(128) DEFAULT NULL COMMENT '受控执行错误码',
  `error_message` varchar(1200) DEFAULT NULL COMMENT '受控执行错误信息',
  `started_at` datetime NOT NULL COMMENT '专属执行开始时间',
  `finished_at` datetime DEFAULT NULL COMMENT '专属执行终态时间',
  `version_no` bigint NOT NULL DEFAULT '0' COMMENT '乐观并发控制版本',
  `create_time` datetime NOT NULL COMMENT '创建时间',
  `update_time` datetime NOT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_report_execution_id` (`report_execution_id`) COMMENT 'Report 专属执行记录唯一标识约束',
  UNIQUE KEY `uk_report_execution_tool_invocation` (`tool_invocation_id`) COMMENT '每个工具调用仅有一个 Report 专属执行记录',
  KEY `idx_report_execution_run` (`run_id`,`started_at`) COMMENT '按运行查询 Report 执行的索引',
  KEY `idx_report_execution_output_artifact` (`output_artifact_id`) COMMENT '按输出 Artifact 查询 Report 执行的索引',
  CONSTRAINT `fk_report_execution_output_artifact` FOREIGN KEY (`output_artifact_id`) REFERENCES `artifact_ledger` (`artifact_id`),
  CONSTRAINT `fk_report_execution_tool_invocation` FOREIGN KEY (`tool_invocation_id`) REFERENCES `tool_invocation_ledger` (`tool_invocation_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Report 专属执行状态与终态投影';

-- ---------------------------- report_execution_input_artifact ----------------------------
CREATE TABLE IF NOT EXISTS `report_execution_input_artifact` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键',
  `report_execution_id` varchar(64) NOT NULL COMMENT '关联的 Report 专属执行记录标识',
  `artifact_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '按用户或 ReAct 显式选择的输入 Artifact 标识',
  `input_order` int NOT NULL COMMENT '输入材料在报告上下文中的稳定顺序，从零开始',
  `create_time` datetime NOT NULL COMMENT '创建时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_report_execution_input_artifact` (`report_execution_id`,`artifact_id`) COMMENT '同一 Report 不重复关联同一输入 Artifact 的约束',
  UNIQUE KEY `uk_report_execution_input_order` (`report_execution_id`,`input_order`) COMMENT '同一 Report 输入材料顺序唯一约束',
  KEY `idx_report_execution_input_artifact` (`artifact_id`) COMMENT '按输入 Artifact 查询被引用 Report 的索引',
  CONSTRAINT `fk_report_input_artifact` FOREIGN KEY (`artifact_id`) REFERENCES `artifact_ledger` (`artifact_id`),
  CONSTRAINT `fk_report_input_execution` FOREIGN KEY (`report_execution_id`) REFERENCES `report_execution` (`report_execution_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Report 执行与输入 Artifact 的有序关联';

-- ---------------------------- run_ledger ----------------------------
CREATE TABLE IF NOT EXISTS `run_ledger` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键',
  `run_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '单次执行唯一标识',
  `session_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '所属会话标识',
  `request_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '请求标识',
  `trace_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '链路追踪标识',
  `agent_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Agent 标识',
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '租户标识',
  `user_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '用户标识',
  `trigger_source` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '触发来源',
  `status` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '执行状态',
  `error_code` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '错误码',
  `error_message` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT '错误信息',
  `summary` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT '执行摘要',
  `query_text` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT 'Original user input for this run',
  `idempotency_key` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '幂等键',
  `supersedes_run_id` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '旧 Run：本 Run 替代的目标',
  `superseded_by_run_id` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '替代本 Run 的新 Run；REVERT 为 NULL',
  `superseded_at` datetime(3) DEFAULT NULL COMMENT '被替代/回退时间；NULL 表示默认视图可见',
  `supersede_mode` varchar(16) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'EDIT / REGENERATE / REVERT',
  `ext_json` json DEFAULT NULL COMMENT '扩展字段',
  `started_at` datetime DEFAULT NULL COMMENT '开始时间',
  `finished_at` datetime DEFAULT NULL COMMENT '结束时间',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_run_ledger_run_id` (`run_id`),
  UNIQUE KEY `uk_run_ledger_idempotency_key` (`idempotency_key`),
  KEY `idx_run_ledger_session_id` (`session_id`),
  KEY `idx_run_ledger_request_id` (`request_id`),
  KEY `idx_run_ledger_trace_id` (`trace_id`),
  KEY `idx_run_ledger_agent_id` (`agent_id`),
  KEY `idx_run_ledger_started_at` (`started_at`),
  KEY `idx_run_ledger_user_session` (`user_id`,`session_id`),
  KEY `idx_run_ledger_session_active` (`session_id`,`superseded_at`,`started_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='执行账本表';

-- ---------------------------- run_user_input_request ----------------------------
CREATE TABLE IF NOT EXISTS `run_user_input_request` (
  `request_id` varchar(64) NOT NULL COMMENT 'ui_ 前缀的用户输入请求标识',
  `run_id` varchar(64) NOT NULL COMMENT '源 Run',
  `session_id` varchar(64) NOT NULL COMMENT '归属会话',
  `user_id` varchar(64) DEFAULT NULL COMMENT '归属用户；历史空值按不可见处理',
  `tool_call_id` varchar(128) DEFAULT NULL COMMENT '续跑配对用的 tool_call_id',
  `kind` varchar(32) NOT NULL DEFAULT 'QUESTION' COMMENT 'QUESTION；PLAN_APPROVAL 由后续任务加入',
  `question` text NOT NULL COMMENT '问题正文，服务端限长 2000',
  `options_json` text COMMENT '选项 JSON 数组 [{id,label,description}]',
  `questions_json` text COMMENT '规范问题数组 [{id,header,question,options,multiSelect,allowOther}]；旧记录为空',
  `allow_free_text` tinyint(1) NOT NULL DEFAULT '1' COMMENT '是否允许自由文本回答',
  `status` varchar(16) NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/ANSWERED/EXPIRED/CANCELLED',
  `answer_option_id` varchar(64) DEFAULT NULL COMMENT '选择的选项',
  `answer_text` text COMMENT '自由文本回答',
  `answers_json` text COMMENT '多题回答 [{questionId,optionIds,text}]；旧单题回答为空',
  `resume_request_id` varchar(64) DEFAULT NULL COMMENT '回答成功后生成的续跑请求标识',
  `resume_run_id` varchar(64) DEFAULT NULL COMMENT '续跑 Run；CAS 认领成功后写入',
  `expires_at` datetime DEFAULT NULL COMMENT '过期时间；NULL 表示不过期，惰性判定',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `answered_at` datetime DEFAULT NULL,
  PRIMARY KEY (`request_id`),
  UNIQUE KEY `uk_run_user_input_resume_request` (`resume_request_id`),
  KEY `idx_run_user_input_run_status` (`run_id`,`status`),
  KEY `idx_run_user_input_user_status` (`user_id`,`status`),
  KEY `idx_run_user_input_session_status` (`session_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='HITL 用户提问与回答';

-- ---------------------------- runtime_event_ledger ----------------------------
CREATE TABLE IF NOT EXISTS `runtime_event_ledger` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键',
  `runtime_event_id` varchar(64) NOT NULL COMMENT '运行事实唯一标识',
  `run_id` varchar(64) DEFAULT NULL COMMENT '所属运行标识',
  `session_id` varchar(64) DEFAULT NULL COMMENT '所属会话标识',
  `request_id` varchar(128) DEFAULT NULL COMMENT '所属请求标识',
  `tool_invocation_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '所属通用工具调用账本标识',
  `sequence_no` int NOT NULL COMMENT '同一工具调用内的上游事件正序号',
  `upstream_event_id` varchar(80) NOT NULL COMMENT '上游 Python 事件唯一标识，用于幂等去重',
  `event_type` varchar(64) NOT NULL COMMENT '受控运行事实类型',
  `stage` varchar(64) NOT NULL COMMENT 'Rich Tool 领域阶段',
  `status` varchar(32) NOT NULL COMMENT '阶段执行状态',
  `occurred_at` datetime NOT NULL COMMENT '上游事件发生时间',
  `recorded_at` datetime NOT NULL COMMENT 'Java 成功记录事实的时间',
  `message` varchar(1200) NOT NULL COMMENT '受控阶段摘要，不保存正文或原始响应',
  `presentation_kind` varchar(64) DEFAULT NULL COMMENT '展示补充数据类型',
  `payload_schema_version` varchar(32) DEFAULT NULL COMMENT '展示补充数据的结构版本',
  `payload_json` text COMMENT '受控且限长的展示补充数据 JSON',
  `artifact_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '关联的既有 artifact 账本标识',
  `error_code` varchar(128) DEFAULT NULL COMMENT '受控错误码',
  `error_message` varchar(1200) DEFAULT NULL COMMENT '受控错误信息',
  `create_time` datetime NOT NULL COMMENT '创建时间',
  `update_time` datetime NOT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_runtime_event_id` (`runtime_event_id`) COMMENT '运行事实唯一标识约束',
  UNIQUE KEY `uk_runtime_event_invocation_sequence` (`tool_invocation_id`,`sequence_no`) COMMENT '同一调用内事件顺序唯一约束',
  UNIQUE KEY `uk_runtime_event_invocation_upstream` (`tool_invocation_id`,`upstream_event_id`) COMMENT '同一调用内上游事件幂等唯一约束',
  KEY `idx_runtime_event_run_invocation` (`run_id`,`tool_invocation_id`,`sequence_no`) COMMENT '按运行和调用顺序读取事实的索引',
  KEY `idx_runtime_event_artifact` (`artifact_id`) COMMENT '按关联产物查询运行事实的索引',
  CONSTRAINT `fk_runtime_event_artifact` FOREIGN KEY (`artifact_id`) REFERENCES `artifact_ledger` (`artifact_id`),
  CONSTRAINT `fk_runtime_event_tool_invocation` FOREIGN KEY (`tool_invocation_id`) REFERENCES `tool_invocation_ledger` (`tool_invocation_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Rich Tool 通用追加式运行事实账本';

-- ---------------------------- session_ledger ----------------------------
CREATE TABLE IF NOT EXISTS `session_ledger` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键',
  `session_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '会话唯一标识',
  `tenant_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '租户标识',
  `user_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '用户标识',
  `agent_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Agent 标识',
  `title` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '会话标题',
  `status` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '会话状态',
  `latest_request_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '最近一次请求标识',
  `latest_query_text` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT '最近一次问题摘要',
  `latest_summary_text` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT '最近一次结果摘要',
  `run_count` int DEFAULT '0' COMMENT '累计 run 次数',
  `finished_run_count` int DEFAULT '0' COMMENT '成功 run 次数',
  `failed_run_count` int DEFAULT '0' COMMENT '失败 run 次数',
  `idempotency_key` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '幂等键',
  `ext_json` json DEFAULT NULL COMMENT '扩展字段',
  `started_at` datetime DEFAULT NULL COMMENT '会话开始时间',
  `last_active_at` datetime DEFAULT NULL COMMENT '最近活跃时间',
  `event_seq` bigint NOT NULL DEFAULT '0' COMMENT '会话内 SSE 高水位；delta 占号但不逐帧回写',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  `pinned` tinyint(1) NOT NULL DEFAULT '0' COMMENT '置顶',
  `archived` tinyint(1) NOT NULL DEFAULT '0' COMMENT '归档',
  `deleted_at` datetime DEFAULT NULL COMMENT '软删除时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_session_ledger_session_id` (`session_id`),
  UNIQUE KEY `uk_session_ledger_idempotency_key` (`idempotency_key`),
  KEY `idx_session_ledger_agent_id` (`agent_id`),
  KEY `idx_session_ledger_last_active_at` (`last_active_at`),
  KEY `idx_session_ledger_latest_request_id` (`latest_request_id`),
  KEY `idx_session_ledger_user_active` (`user_id`,`last_active_at`),
  KEY `idx_session_ledger_user_lifecycle` (`user_id`,`deleted_at`,`archived`,`pinned`,`last_active_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='会话账本表';

-- ---------------------------- tool_invocation_ledger ----------------------------
CREATE TABLE IF NOT EXISTS `tool_invocation_ledger` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键',
  `tool_invocation_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Tool 调用唯一标识',
  `tool_call_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '模型或运行时工具调用编号',
  `run_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '所属 run 标识',
  `session_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '所属会话标识',
  `request_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '请求标识',
  `trace_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '链路追踪标识',
  `step_no` int DEFAULT NULL COMMENT '步骤号',
  `tool_name` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '工具名称',
  `tool_type` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '工具类型',
  `tool_version` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '工具版本',
  `request_summary` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT '输入摘要',
  `request_payload_json` longtext COLLATE utf8mb4_unicode_ci COMMENT '工具完整请求事实 JSON（非截断，敏感运行时字段已脱敏）',
  `response_summary` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT '输出摘要',
  `response_payload_json` longtext COLLATE utf8mb4_unicode_ci COMMENT '工具完整响应事实 JSON（非截断，敏感运行时字段已脱敏）',
  `latency_ms` bigint DEFAULT NULL COMMENT '耗时毫秒',
  `status` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '调用状态',
  `error_code` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '错误码',
  `error_message` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT '错误信息',
  `artifact_ref` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '关联产物引用',
  `idempotency_key` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '幂等键',
  `ext_json` json DEFAULT NULL COMMENT '扩展字段',
  `started_at` datetime DEFAULT NULL COMMENT '开始时间',
  `finished_at` datetime DEFAULT NULL COMMENT '结束时间',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  `llm_invocation_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '父 LLM 调用账本标识；非 LLM 触发或历史记录无法确认时为空',
  `dispatch_order` int DEFAULT NULL COMMENT '同一父 LLM 返回多个工具调用时的稳定分发顺序，从 0 开始',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tool_invocation_ledger_tool_invocation_id` (`tool_invocation_id`),
  UNIQUE KEY `uk_tool_invocation_ledger_idempotency_key` (`idempotency_key`),
  KEY `idx_tool_invocation_ledger_run_id` (`run_id`),
  KEY `idx_tool_invocation_ledger_session_id` (`session_id`),
  KEY `idx_tool_invocation_ledger_request_id` (`request_id`),
  KEY `idx_tool_invocation_ledger_trace_id` (`trace_id`),
  KEY `idx_tool_invocation_ledger_tool_name` (`tool_name`),
  KEY `idx_tool_invocation_ledger_started_at` (`started_at`),
  KEY `idx_tool_invocation_tool_call_id` (`tool_call_id`),
  KEY `idx_tool_invocation_llm_dispatch` (`llm_invocation_id`,`dispatch_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Tool 调用账本表';

-- ---------------------------- user_account ----------------------------
CREATE TABLE IF NOT EXISTS `user_account` (
  `user_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '用户 ID',
  `login_name` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '规范化登录名：去除首尾空白并转小写',
  `password_hash` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'BCrypt 单向密码哈希',
  `nickname` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '昵称',
  `role` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'USER' COMMENT '角色：USER、ADMIN',
  `status` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ENABLED' COMMENT '状态：ENABLED、DISABLED',
  `last_login_at` datetime(3) DEFAULT NULL COMMENT '最近一次登录成功时间',
  `deleted` tinyint NOT NULL DEFAULT '0' COMMENT '软删除标记：0 正常、1 已删除',
  `create_time` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  `update_time` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间',
  PRIMARY KEY (`user_id`),
  UNIQUE KEY `uk_user_account_login_name` (`login_name`),
  KEY `idx_user_account_role` (`role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='用户账号';

-- ---------------------------- user_auth_session ----------------------------
CREATE TABLE IF NOT EXISTS `user_auth_session` (
  `session_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '刷新会话 ID，访问令牌的 sid 声明指向它',
  `user_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '所属用户 ID',
  `refresh_token_hash` char(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '刷新令牌 SHA-256 摘要，明文不落库',
  `previous_refresh_token_hash` char(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '上一代刷新令牌 SHA-256 摘要，仅用于检测顺序重放；明文不落库',
  `device_name` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '客户端自报设备名',
  `ip` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '登录或最近刷新时的客户端 IP',
  `user_agent` varchar(512) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '登录或最近刷新时的 User-Agent',
  `expires_at` datetime(3) NOT NULL COMMENT '滑动过期时间，每次刷新延后 30 天',
  `absolute_expires_at` datetime(3) NOT NULL COMMENT '绝对过期上限，创建后 365 天不再延长',
  `created_at` datetime(3) NOT NULL COMMENT '会话创建时间',
  `last_seen_at` datetime(3) NOT NULL COMMENT '最近一次刷新时间',
  `revoked_at` datetime(3) DEFAULT NULL COMMENT '吊销时间；非空表示会话已失效',
  PRIMARY KEY (`session_id`),
  UNIQUE KEY `uk_user_auth_session_refresh_hash` (`refresh_token_hash`),
  UNIQUE KEY `uk_user_auth_session_previous_refresh_hash` (`previous_refresh_token_hash`),
  KEY `idx_user_auth_session_user` (`user_id`,`created_at`),
  KEY `idx_user_auth_session_expiry` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='用户刷新会话';

SET FOREIGN_KEY_CHECKS = 1;
