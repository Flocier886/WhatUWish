/**
 * 仓储适配器根包，按底层持久化方式分组。
 *
 * <ul>
 *   <li>{@code mysql}：MyBatis/MySQL 实现，由 {@code ledger.persistence.type=mysql} 激活，是生产与本地有库环境的实现。</li>
 *   <li>{@code inmemory}：进程内实现，由 {@code ledger.persistence.type=memory}（属性缺省时也生效）激活，重启即丢失。</li>
 * </ul>
 *
 * <p>两组实现同一批 domain 仓储端口，因此目录按“使命”（持久化方式）分开，而不是按业务板块堆在一起。</p>
 */
package com.flocier.infrastructure.adapter.repository;
