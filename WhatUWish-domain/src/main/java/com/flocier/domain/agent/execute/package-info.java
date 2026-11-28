/**
 * Agent 执行编排：一次 Run 内的 ReAct 工作流、步骤节点与策略装配。
 *
 * <p>这里编排“如何跑一次 Run”，不等同于 {@code agent.runtime} 中可被工具与节点复用的
 * 底层执行能力（LLM、tool、memory、workspace 等）。</p>
 */
package com.flocier.domain.agent.execute;
