# 记忆重排模型

## 范围与入口

在设置中的记忆插件配置页「模型」节增加可选重排模型槽，复用 PluginModelSection 与 ModelSlot。只列 purpose=rerank 且支持文本输入的档案；保存和清空使用既有 plugin.set-model，下一次运行生效。

## UX 初稿

S1–S3，v1，2026-11-02，初稿；实现前归档，尚未经过用户视觉确认。Operate 模式，沿用既有单列布局、主题与交互。

![亮色设计](assets/design-light-v1.png)
![暗色设计](assets/design-dark-v1.png)

设计源：[HTML](assets/design-v1.html)。S1 对应未配置和清空；S2 对应选择、保存、返回；S3 对应加载、错误与降级。亮暗、窄窗、长文本与键盘验收沿用通用模型选择器，不另建界面组件。

## 运行裁决

检索候选形成后、预算筛选前使用专用重排模型。仅对最多 64 条非 always 候选评分；always 与 id/tag/phrase 的优先级仍先于相关性。重排不创造候选，不修改权威记忆。无配置、空查询或不足两条候选不调用；超时（3 秒）或非法响应整体退回原排序并记录降级原因。结果和降级证据随既有上下文事件落盘，投影仍只搬运记录正文。

协议适配器归记忆插件，兼容 POST /rerank 的 model/query/documents/top_n/return_documents 与 results[index,relevance_score]。完整响应校验索引唯一、覆盖全部输入和分数有限。官方协议依据：https://docs.siliconflow.cn/docs/api/rerank-post 和 https://api.jina.ai/docs 。

遵循统一插件边界 §23 的协议归属，不将重排端点加入 core。辅助模型访问增加通用 bind 工厂：仅给当前贡献在 manifest 和 auxiliaryModelSlots 双重声明的槽绑定回调；凭据只在 owner 回调执行时交付，不进入配置口袋。返回调用器在调用前后检查插件代有效性。该通用能力扩展了运行贡献原先只允许预定义文本/向量端口的范围，保持 owner 隔离。

## 出网审计的精确豁免

`test/public-surface.test.ts` 原先禁止整个记忆包接触 fetch、端点和模型凭据。根据统一插件边界 §23「重排序等插件各自拥有协议适配器」及本需求，唯一例外是 `src/rerank-model.ts`。扫描正则保持原样，断言必须且只能命中此文件；这份例外不允许仓储、召回器、设置界面接触网络或凭据。owner 的双重槽声明及代有效性由 runtime 行为测试覆盖；无认证、索引校验、超时、运行取消由插件用例覆盖。外部异常只记录分类，不把凭据或远端正文写入会话。
