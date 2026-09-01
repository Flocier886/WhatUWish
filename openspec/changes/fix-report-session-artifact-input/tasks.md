## 1. Report 输入授权收口

- [x] 1.1 将显式 Report 输入 Artifact 的 Run 校验调整为同 Session 历史 Run 可用，同时保留现有可见性、角色、格式、存储与预算校验。
- [x] 1.2 保持自动候选发现仍只选择当前 Run 的 DeepSearch 研究材料，不扫描会话历史。

## 2. 回归与真实验收

- [x] 2.1 更新定向测试，覆盖同 Session 跨 Run 放行、跨 Session 拒绝及既有非文本/不可用输入拒绝。
- [ ] 2.2 运行离线定向回归，并以当前连续会话 Artifact 做一次 Report HTML 真实验收；记录结果，不提交、推送或归档。
