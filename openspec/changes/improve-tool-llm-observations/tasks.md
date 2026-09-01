# 改进工具层 LLM Observation 质量任务

## 进度
- [x] 1. 梳理当前 observation 消费链路和低质量工具清单
- [x] 2. 改进 Java skill 工具 observation
- [x] 3. 改进 Python 工具 observation
- [x] 4. 补充 observation 质量测试
- [ ] 5. 回归 ReAct live 测试
- [x] 6. 清理和文档确认

## 1. 梳理当前 observation 消费链路和低质量工具清单
- [x] 1.1 确认 `ReActAgent` TOOL message 和 `lastObservation` 仍优先消费 `llmObservation`
- [x] 1.2 确认 `DefaultToolRunner` 不负责把 `structuredOutput` 全局拼接进 observation
- [x] 1.3 列出当前 Java skill 工具中 observation 只有状态句的实现点
- [x] 1.4 列出当前 Python 工具中 observation 只有状态句的实现点
- [x] 1.5 对照隔壁 master 项目的工具返回方式，确认“工具自己组织 observation”的边界

## 2. 改进 Java skill 工具 observation
- [x] 2.1 改进 `skill_tool` 的 skill 列表 observation，包含 skill 名称、描述、脚本摘要和下一步建议
- [x] 2.2 改进 `skill_tool` 的 skill 详情 observation，包含 `SKILL.md` 内容预览、脚本、references/assets 摘要
- [x] 2.3 改进 `skill_read_tool`，读取成功时把文件内容预览放入 `llmObservation`
- [x] 2.4 改进 `skill_list_directory_tool`，把目录项列表放入 `llmObservation`
- [x] 2.5 改进 `skill_glob_tool`，把匹配路径列表放入 `llmObservation`
- [x] 2.6 改进 `skill_grep_tool`，把命中路径、行号、片段放入 `llmObservation`
- [x] 2.7 改进 `skill_script_runner_tool`，把 stdout/stderr 摘要、退出码、耗时、artifact refs 放入 `llmObservation`
- [x] 2.8 为大内容、大目录、大量命中补充明确截断提示
- [x] 2.9 确保失败和无结果场景的 observation 包含可执行恢复建议

## 3. 改进 Python 工具 observation
- [x] 3.1 改进 `file_read`，读取成功时把内容预览放入 `llm_observation`
- [x] 3.2 改进 `directory_list`，把目录树或目录项放入 `llm_observation`
- [x] 3.3 改进 `file_search`，把命中路径、行号、片段放入 `llm_observation`
- [x] 3.4 改进 `artifact_read`，把 artifact 内容预览和引用信息放入 `llm_observation`
- [x] 3.5 检查 `web_search` / `web_fetch`，确保 observation 至少包含标题、URL、摘要或搜索命中
- [x] 3.6 改进 `skill_script_runner`，确保 Java 侧收到的 observation 已包含脚本执行摘要和产物引用
- [x] 3.7 为 Python 工具统一补充轻量截断 helper，避免每个工具手写不一致逻辑
- [x] 3.8 保持 Python 工具返回结构兼容现有 `PythonToolAdapter`

## 4. 补充 observation 质量测试
- [x] 4.1 为 `skill_read_tool` 增加 observation 包含实际文件内容的断言
- [x] 4.2 为 `skill_list_directory_tool` 增加 observation 包含目录项的断言
- [x] 4.3 为 `skill_glob_tool` 增加 observation 包含匹配路径的断言
- [x] 4.4 为 `skill_grep_tool` 增加 observation 包含命中文本和行号的断言
- [x] 4.5 为 `skill_script_runner_tool` 增加 observation 包含 stdout/artifact refs 的断言
- [x] 4.6 为 Python `file_read` 增加 observation 包含内容预览的断言
- [x] 4.7 为 Python `directory_list` 增加 observation 包含目录项的断言
- [x] 4.8 为 Python `file_search` 增加 observation 包含命中片段的断言
- [x] 4.9 为 Python `artifact_read` 增加 observation 包含 artifact 内容预览的断言
- [x] 4.10 增加或调整测试，防止 observation 退化为只有“已读取/已列出/已找到”的状态句

## 5. 回归 ReAct live 测试
- [x] 5.1 编译 Java 模块：`mvn -s .mvn-temp-settings.xml -pl ai-agent-station-study-app -am -DskipTests compile test-compile`
- [ ] 5.2 运行 Java skill 工具相关单元测试（当前 app pom 固定 `<skipTests>true</skipTests>`，Maven 未实际执行测试）
- [x] 5.3 运行 Python 工具测试：`python -m pytest app/tests/test_runtime_smoke.py app/tests/test_skill_script_runner.py`
- [x] 5.4 运行新增的 Python observation 测试
- [ ] 5.5 回归 `ReActSkillLiveTest`，确认 master-style skill 工具链路不会因为重复读取走到最大步数
- [ ] 5.6 回归 `ReActPythonToolFlowLiveTest`，确认 Python 工具结果能被模型用于下一步决策
- [ ] 5.7 检查日志中没有默认调用 `skill_execute_tool`

## 6. 清理和文档确认
- [x] 6.1 确认没有为了省事把 `structuredOutput` 全局拼入 observation
- [x] 6.2 确认没有引入 ledger/artifact/ReAct 大范围重构
- [x] 6.3 确认新增 helper 足够轻量，没有制造新的重型抽象
- [x] 6.4 确认新增代码中的关键注释使用中文
- [x] 6.5 总结实际修改范围、测试结果和仍需后续 ledger/artifact 阶段处理的内容

## 完成标准
- [ ] Java skill 工具 observation 包含真实内容、路径、命中片段、脚本输出或产物引用
- [ ] Python 工具 observation 包含真实内容预览、目录项、搜索命中或 artifact 内容
- [ ] 工具失败和无结果场景给出明确恢复建议
- [ ] ReAct 不再因为空泛 observation 重复调用同一工具到最大步数
- [ ] 本次修改没有扩大到 ledger/artifact/ReAct 架构重写
