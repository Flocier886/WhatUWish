## ADDED Requirements

### Requirement: 正式历史数据源替换内存占位
前端 RuntimeEventApiDataSource MUST 通过后端 Runtime 历史查询 API 实现会话列表、会话详情、Session 内 Run 列表和单 Run Replay。它 MUST 校验返回的 Runtime Event v1 必要关联字段，且不得使用数据库、本地 artifact storage 或仅限当前页面进程的 Run Map 作为历史事实来源。

#### Scenario: 刷新浏览器后加载已完成会话
- **WHEN** 用户刷新前端并选择一个已有的后端 Session
- **THEN** 数据源从 HTTP 读取该 Session 的 Run 和历史事件，而不是依赖刷新前的内存数据

### Requirement: 历史与实时共用状态归并和渲染
前端 MUST 将历史 Run 和 Runtime Event v1 通过既有 `REPLAY_LOADED` / reducer 路径送入与实时 SSE 相同的状态模型和渲染器。历史 Run MUST 标记为 `isHistorical` 并立即完整展示；历史加载 MUST NOT 触发 token 队列、流式淡入等待或新的 SSE 订阅。

#### Scenario: 打开含工具和产物的历史 Run
- **WHEN** 用户从 Session 历史中选中一个已完成、包含工具和 artifact 的 Run
- **THEN** 前端使用与实时 Run 相同的工具、artifact、过程与唯一最终结论展示规则，并且不启动 SSE 连接

### Requirement: 本地 pending Session 与远端历史会话合并
前端 MUST 为新建但尚未产生 Run 的 Session 保留本地 UUID 和可发送状态；加载远端会话列表时 MUST 按 sessionId 合并 pending Session 与持久化摘要，不得用任一远端 sessionId 覆盖新窗口，也不得将不同窗口的 Run 合并。

#### Scenario: 新窗口与既有历史同时存在
- **WHEN** 用户创建一个尚未发送消息的新窗口，并刷新已有历史会话列表
- **THEN** 新窗口保留其原始 sessionId 且可以启动首个 Run，已有会话仍各自显示其对应的历史 Run

### Requirement: 历史加载失败不破坏实时状态
前端 MUST 在历史请求失败、数据校验失败或返回未找到时保留当前已加载的会话和实时输出，并在问题区域记录可读错误；它 MUST NOT 清空其他 Session 的 Run 或主动中止正在进行的 SSE Run。

#### Scenario: 请求已被删除的 Run
- **WHEN** 用户尝试打开后端返回未找到的历史 runId
- **THEN** 前端显示该历史加载失败的信息，并保留当前选择的其他 Run 和任何正在进行的实时输出
