/**
 * RAG 能力域：知识入库、切分、增强检索与检索组件适配。
 *
 * <p>该能力靠知识库与向量检索提供资料，不属于单次 Agent Run 的运行时底座，
 * 因此独立于 {@code agent.runtime}；ReAct Tool 只通过受控检索入口消费它。</p>
 */
package com.flocier.domain.agent.rag;
