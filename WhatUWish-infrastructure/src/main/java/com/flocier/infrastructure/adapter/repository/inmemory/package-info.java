/**
 * 进程内仓储实现。
 *
 * <p>当 {@code ledger.persistence.type=memory}（属性缺省时也生效）时注册为对应 domain 仓储端口的实现。
 * 数据只存在 JVM 内存中，进程重启即丢失，适合无数据库的本地演示和单元测试装配。
 * 名称中的 InMemory 指“内存持久化方式”，与 session working memory 记忆板块无关——
 * 这里也有 working memory 的仓储实现，只是因为它同样受全局持久化开关控制。</p>
 *
 * <p>例外：{@code InMemoryLedgerFactRepository} 目前没有对应的 MySQL 实现，因此没有条件注解，
 * 始终注册为 {@code ILedgerFactRepository} 的唯一实现，其数据也不会持久化。</p>
 */
package com.flocier.infrastructure.adapter.repository.inmemory;
