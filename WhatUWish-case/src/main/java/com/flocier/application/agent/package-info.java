/**
 * Agent 应用编排层：trigger 进入主链路的稳定 seam。
 *
 * <p>本层按用例组织路由与编排，把协议无关的请求转换为领域命令，再把领域结果映射为
 * 展示视图；校验规则、Artifact 登记、账本写入、运行时执行等细节归 domain。</p>
 *
 * <h2>子包职责</h2>
 * <ul>
 *   <li>{@code auth}：注册、登录、刷新、改密与令牌校验的用例编排。</li>
 *   <li>{@code artifact}：文件访问 seam，按当前登录用户解析 Artifact 访问主体。</li>
 *   <li>{@code browser}：Agent 浏览器会话与扩展配对的用例编排；Socket / 实现在 domain port 之后。</li>
 *   <li>{@code catalog}：Runtime Event API 可启动能力的目录与描述。</li>
 *   <li>{@code desktopcontrol}：桌面接管状态迁移与归属校验。</li>
 *   <li>{@code execute}：Agent 命令、执行策略与 Runtime Agent 调度。</li>
 *   <li>{@code file}：Run 前会话文件的上传、选择、预览与下载编排；命名、MIME 与预览规则
 *       位于 {@code domain.agent.runtime.file.ConversationFilePolicy}。</li>
 *   <li>{@code image}：图片工作台用例，仅做命令/视图映射，领域逻辑位于
 *       {@code domain.agent.image}。</li>
 *   <li>{@code runtimeevent.live}：实时事件的作用域、订阅注册表与发布适配。</li>
 *   <li>{@code runtimeevent.history}：历史会话 / Run 查询与回放 DTO。</li>
 *   <li>{@code stream}：协议无关的会话输出端口与 Printer 适配（含 RUN_STATUS 事件适配）；
 *       SSE 帧格式只在 trigger 侧实现。</li>
 * </ul>
 *
 * <h2>边界约束</h2>
 * <ul>
 *   <li>本层不持有 {@code SseEmitter} / {@code ResponseBodyEmitter}，不做 SSE / WebSocket 帧编码。</li>
 *   <li>本层不直接依赖 infrastructure；数据访问通过 domain 暴露的 repository / port。</li>
 *   <li>本层不复制 domain 的校验与落地规则；需要复用内核时只做命令与结果转换。</li>
 * </ul>
 */
package com.flocier.application.agent;
