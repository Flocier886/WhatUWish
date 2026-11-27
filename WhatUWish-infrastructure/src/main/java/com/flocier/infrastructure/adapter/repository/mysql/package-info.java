/**
 * MySQL/MyBatis 仓储实现，由 {@code ledger.persistence.type=mysql} 激活。
 *
 * <p>除 domain 仓储端口实现外，{@code AgentBrowserSessionPersistenceService} 也放在这里：
 * 它是浏览器会话映射的事务写路径，事务边界只包住数据库调用，供 {@code adapter/port}
 * 的 Agent 浏览器适配器复用。</p>
 */
package com.flocier.infrastructure.adapter.repository.mysql;
