/**
 * Skill runtime 领域层。
 *
 * <p>这里集中放置 skill 包解析、注册、路径保护与注册脚本发现。
 * 主链路只通过 skills_search、skill_view 与 workspace/bash 工具使用 skill；
 * 旧的子空间执行链路已删除，不再保留兼容入口。</p>
 */
package com.flocier.domain.agent.runtime.skill;
