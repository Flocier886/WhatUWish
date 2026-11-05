## 1. 多源搜索

- [x] 1.1 按 master 协议实现 Exa、Brave、GPT Responses、Grok Provider 及配置加载，兼容原单 Tavily 配置。
- [x] 1.2 实现普通 web_search 的优先级失败切换和域名过滤，保留 DeepSearch 聚合与来源合同。
- [x] 1.3 更新 Java 工具参数与无密钥配置示例，说明各 Provider 的 endpoint、model 和权限条件。

## 2. 网页提炼

- [x] 2.1 为 web_fetch 增加可选 prompt 模型提炼，保留原始 source Artifact、失败降级与旧调用合同。

## 3. 验证与交接

- [x] 3.1 使用 MockTransport/假模型验证 Provider 协议、过滤、切换、DeepSearch 兼容及网页提炼降级，运行定向回归和 OpenSpec 校验。
- [x] 3.2 编写 4A 交接，分别记录已验证事实、待配置后的真实验收、阶段外问题和已修复中间故障。
- [x] 3.3 用户配置新增 Provider 并下令后，执行真实联网及 Agent/Live/Replay 验收，再记录最终结果。
