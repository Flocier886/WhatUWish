# 联调与验收指南：实时运行输出工作台

## 前置条件

- Java 服务在本地开发配置下运行，并可访问 `http://127.0.0.1:8091`。
- 已存在至少一个可用 ReAct Agent。
- 前端依赖已安装。
- 前端运行环境将 API 根地址配置为后端地址；示例：`VITE_AGENT_API_BASE_URL=http://127.0.0.1:8091`。

## 自动化验证

在 `frontend/` 目录执行：

```powershell
npm run lint
npm run test -- --run
npm run build
npm run test:e2e
```

在仓库根目录执行：

```powershell
mvn -pl ai-agent-station-study-domain,ai-agent-station-study-case,ai-agent-station-study-trigger -am -DskipTests compile
```

如需执行 Runtime Event 单元测试：

```powershell
mvn -pl ai-agent-station-study-case -am '-Dtest=RuntimeEventSessionRegistryTest' '-Dsurefire.failIfNoSpecifiedTests=false' test
```

## 真实联调场景

1. 启动前端，确认 Agent 选择器来自正式 `query_available_agents` 响应，而非 demo Agent。
2. 提交一个会触发普通模型回复的任务。页面应迅速显示连接/运行状态；收到 `LLM_RESPONSE` 后，内容平稳渐进出现，最终状态为完成。
3. 提交一个会触发工具的任务。验证工具卡显示工具名、成功或失败、摘要；展开卡片后能阅读 observation 或错误原因。
4. 使用会生成 artifact 的工具。验证显示名称、类型、摘要和引用，且浏览器页面和开发者工具内均不出现本地存储路径、存储键、下载 URL、预览 URL 或 artifact 正文。
5. 在输出不断到达时保持滚动条在底部，验证视图自然跟随。随后向上滚动阅读旧内容，验证页面不强制跳回底部，且可通过“返回最新”回到输出末尾。
6. 模拟或制造连接中断与运行失败，验证已显示内容保留、状态不显示为成功、失败原因或连接说明清晰可见。

## 范围确认

- 本轮验收不要求 session 历史查询、Run Replay、artifact 下载/预览。
- 本轮不是 token 级模型输出验证；它验证的是既有 Runtime Event 到达后的实时、稳定、渐进展示。
