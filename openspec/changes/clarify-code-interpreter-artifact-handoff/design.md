## Context

3B 沿用 master 的 CIAgent、FinalAnswerCheck、十步预算及最终文件交付顺序。3C Run `fd17ed84-4928-4d6a-bda5-ec2f784e852f` 的内部 Agent 第一步读取、第二步写报告，之后持续指出写入工具未返回 Artifact ID，第三步还出现自然语言终答解析错误，最终耗尽十步。验收任务要求主 Agent 最终返回 ID 是合理的，但主 Agent 将其原样写进了内部 `task`。

本站的 Python 包装层仅在内部 Agent 成功终答后采集 `outputs/`；Java 再持久化并登记 Artifact。master 也在内部执行完成后上传最终产物。内部 Agent 没有可查询的已登记输出 ID，当前终答提示却按完整任务逐项判断。

## Goals / Non-Goals

**Goals:**

- 让主 Agent 明白工具完成后会返回已登记 ID，内部 `task` 只需要可在沙箱内完成的工作。
- 当 `task` 仍包含最终 ID 要求时，内部 Agent 和 FinalAnswerCheck 仍按可执行的分析与写文件部分判断完成。
- 保持失败、取消、登记失败不声明有效 ID 的既有行为。

**Non-Goals:**

- 不把 Artifact Ledger 或 Java 登记能力下沉到内部沙箱。
- 不提高十步预算、不因文件存在就自动宣告任务完成、不重写 master 的 CIAgent 循环。

## Decisions

1. Java 工具说明与 `task` 参数说明显式标注交付顺序：写文件后结束内部分析，由工具登记并返回 ID。这样优先减少主 Agent 误派任务。
2. 在 Python 现有 master 风格任务模板与 `final_answer` 判定提示中加入本站交付边界。对于要求最终文件 ID 的委托，内部 Agent 只需写出文件并报告结论；评估器不要求先看到登记 ID。两处保持一致，避免执行器和判定器给出相反指令。
3. 保持 `run_interpreter` 成功终态、Java `outputs.persist` 与 `delivery.register` 的现有顺序。拒绝在内部生成占位 ID，也不通过文件存在绕开终答检查，因为这会使未完成分析误报成功。

## Risks / Trade-offs

- 模型仍可能违反格式或错误判断完成。用原失败委托做真实模型复测，并保留步骤耗尽保护；不将提示修正描述为绝对保证。
- 单靠工具说明不能约束每次主 Agent 派发，因此内部任务模板与判定提示也必须明确边界。

## Migration Plan

不需要数据库迁移或新增配置。部署 Java 工具说明与 Python 提示后复测同类 Run；回退仅涉及本次文本约定，原有文件登记和历史数据不变。

## Open Questions

无阻塞问题。真实模型的终答稳定性以本次复测证据为准。
