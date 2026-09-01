## ADDED Requirements

### Requirement: Rich Tool Runtime Java 代码保持可逐行审阅
系统 SHALL 使本变更新增或修改的 DeepSearch Runtime Java 代码采用常规多行布局。字段、注入点、方法签名、builder 赋值、持久化映射与事务条件 MUST 能被逐项识别，不得以横向压缩的一行代码承载多个独立语义。

#### Scenario: 审阅运行事实事务服务
- **WHEN** 审阅 DeepSearch Runtime 事实持久化与发布逻辑
- **THEN** 事件幂等、冲突处理、artifact 登记、账本写入、执行投影更新和提交后发布 MUST 以独立且可读的代码块表达

### Requirement: 持久化映射保持字段可追溯
系统 SHALL 使本变更触及的 Runtime Event 与 DeepSearch Execution Repository 映射逐字段表达，并保持 mapper XML 合理缩进。每个领域字段到持久化字段的映射 MUST 可以在不依赖横向滚动的情况下审阅。

#### Scenario: 审阅 Repository 映射
- **WHEN** 审阅 Runtime Event 或 DeepSearch Execution 的 Repository
- **THEN** 实体与 PO 的字段映射 MUST 使用多行 builder 或赋值语句，SQL 条件 MUST 保持多行缩进，且格式化不得改变既有业务行为
