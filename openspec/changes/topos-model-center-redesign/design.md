# 设计

> 状态：**UX 初稿 v1 · 2026-10-30 · 待确认**。设计源：`assets/prototype.html`、`assets/prototype.css`；渲染：`assets/render-ux.mjs`。
> 初稿数值取自 2026-10-30 的 models.dev；「用于」关系与读取时间是示意。

## 一、数据：一个模型的资料从哪来

### 解析顺序

逐字段独立解析，互不连带（端点给了窗口而目录给了思考能力时，两者并存）：

| 序  | 来源 `source` | 条件                                                  | 界面表达                             |
| --- | ------------- | ----------------------------------------------------- | ------------------------------------ |
| 1   | `manual`      | 用户手填                                              | 无标记；详情写「手动设置」           |
| 2   | `endpoint`    | 该端点 `/models` 返回                                 | 无标记；详情写「服务返回」           |
| 3   | `catalog`     | 提供商与模型 ID 都精确命中                            | 无标记；详情写「模型资料库」         |
| 4   | `canonical`   | ID 跨提供商命中，经 `canonical_model_id` 回到原厂记录 | `≈` + 虚线下划线；详情写「原厂资料」 |
| 5   | `name`        | 仅用途：按名称规则                                    | 详情写「根据名称判断」               |
| 6   | 无            | 以上皆无                                              | `—`，不编造                          |

### 跨提供商为什么不取众数

`models.dev` 2,470 个有窗口的 ID 里 434 个在不同提供商下取值不一致。`glm-5.2`：41 家写 1,000,000、25 家写 1,048,576，而原厂记录是 1,000,000。众数会把转售商的抄录误差当事实，所以先走 `canonical_model_id` 到原厂；没有原厂记录时才在同 ID 记录里取**最小值**并标 `≈`——窗口估大的代价是请求失败，估小只是提前压缩。

### 用途分类

优先用 `type`（`image` / `embedding` / `video` / `speech` / `transcription` / `reranking` / `realtime`），其次输出模态，最后名称规则。

- 平台不写任何插件用途名。分类产出开放的 `kind`；`kind = image` 时到 `purposeOptions`（由插件模型槽投影，`modelPurposeOptionsOf`）里找输出模态匹配的用途。没有插件声明时该类模型显示为不可用，这是正确的降级。
- `speech` / `transcription` / `video` / `realtime` 目前无消费者：列出但不可勾选，并说明原因（UX-04、UX-02）。
- 模态只映射 core 已有的 `text | image | audio | video`；`pdf` 丢弃，不新增模态。
- 嵌入模型的 `limit.output` 在资料里是**向量维度**，不是最大输出；解析器必须分开（`text-embedding-3-small` 为 1536）。

### 为什么允许名称推断

旧裁决的理由是「猜错比不猜糟」，但实测不猜的结果是全部默认 `chat`——这本身就是一次最差的猜测，且没有来源、不可见。新规则下名称推断只决定**用途的默认选项**，不写能力数值，来源可见，可更正。

### 思考能力

区分「模型支持」与「已启用」。`ThinkingConfig` 会进入真实请求，错了就是 400，所以：

- 仅 `catalog` 精确命中且映射明确时自动生成配置；`toggle + effort` 映射 `thinking.type+reasoning_effort`，`effort` 映射 `reasoning_effort`。纯 `toggle` 只有已知提供商才知道该用哪个参数。
- `canonical` 只显示「支持 · 未启用」，由用户在详情中启用（UX-05）。
- 默认档取 `high`；没有 `high` 时取可用档位的中间一档。沿用 `topos-model-thinking-settings`：写入的是显式默认值，不引入「由服务决定」。
- `budget_tokens` 类模型没有对应映射，只显示「支持」。

### 写入时机：快照，不是读时计算

运行时只读 `ModelProfile`，**不引用目录**。资料在添加或补全时写入既有字段（`purpose`、模态、`contextWindow`、`thinking`），新字段只放展示信息：

```ts
interface ModelProfile {
  // 既有字段不变
  readonly knowledge?: {
    readonly maxOutputTokens?: number; // 上限事实；不等于 defaults.maxOutputTokens（请求参数）
    readonly dimensions?: number;
    readonly toolCalls?: boolean;
    readonly thinking?: { readonly levels?: readonly string[]; readonly toggle?: boolean };
    readonly displayName?: string;
    readonly releaseDate?: string;
    readonly sources: Readonly<
      Record<string, 'manual' | 'endpoint' | 'catalog' | 'canonical' | 'name'>
    >;
    readonly catalogVersion?: string;
  };
}
```

选快照的理由：① 升级资料库不会静默改变运行行为（窗口变了会改压缩时机）；② 进入运行时的值都经过用户确认动作；③ 运行链路零改动。读时计算的只有 `model.list` 附带的**建议**（`suggestion`），驱动 UX-02。

`maxOutputTokens` 不写入 `defaults`：那是请求参数，写了会改变每次调用。

### 资料库

- 新包 `@topos/model-catalog`（`packages/topos-model-catalog`）：与 doctor 同类的共享库，无运行时依赖。`data/snapshot.json` 由 `tools/update-model-catalog.mjs` 从 models.dev 投影生成，附 MIT 署名。只由 `@topos/host` 依赖，不进 webview，不进 core。
- 提供商匹配：先 `channel.providerId` 别名（`zhipu → zhipuai`、`moonshot → moonshotai-cn`），再按 `baseUrl` 主机匹配，所以自定义渠道指向 `api.deepseek.com` 也能命中。
- 手动更新：「检查更新」下载到 `<home>/cache/model-catalog/`，限 16MB、校验结构，失败继续用内置快照。**默认不联网**，企业环境下出网必须是用户动作。请求只是公开 GET，不带密钥和模型列表。

## 二、RPC

| 方法                            | 变化                                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `model.catalog.list`            | 候选增加 `name`、`kind`、能力、`sources`；端点失败但资料库收录时返回目录候选并带 `degraded`                    |
| `model.catalog.probe`           | **新增**。保存前用表单里的端点与密钥探测，不写盘（对应 dsh 的 `llm/discoverModels`）。取消添加不再留下空渠道   |
| `model.list`                    | 档案附 `suggestion`；附资料库版本                                                                              |
| `model.profile.apply-knowledge` | **新增**。批量应用建议，一次写盘；沿用 `confirmedIncompatibleReferences`，用途变更若破坏默认模型或绑定先要确认 |
| `model.knowledge.refresh`       | **新增**。手动更新资料库                                                                                       |

`ModelCatalogEntry` 增加可选元数据；`listModels` 按 dsh 的字段集合解析（`context_length`、`context_window`、`max_input_tokens`、`limit.context`、`max_output_tokens`、`top_provider.max_completion_tokens` 等）。OpenAI SDK 的 `models.list` 类型不含这些字段，读时按未知对象收窄。

## 三、界面

### 信息架构

页面回答「我有什么模型、各能做什么」。提供商是连接管理，退到第二个页签。用户词汇：**模型**（档案）、**提供商**（渠道）、**思考**（沿用产品既有词）。同一远端模型的多份配置保留，入口改为详情里的「复制为新模型」。

### UX-01 模型库

![UX-01](assets/ux-01-library.png)

按用途分组，可切换按提供商。**不用折叠**（`ux-design-principles` §1.2）。列对齐数字，同列可比。工具调用不设列：几乎都支持，只在不支持时标记（§1.3）。默认模型的标记只有一处。

### UX-02 存量配置

![UX-02](assets/ux-02-backfill.png)

升级后不改写任何内容。提示条给总数，「查看并补全」打开确认清单：列出每个模型将写入什么、来源是什么。`待确认` 组排最前，只放用途有疑问的模型。`canonical` 窗口默认不勾选：它会改变压缩时机，须用户逐项或批量勾选。

### UX-03 / UX-04 添加模型

![UX-03](assets/ux-03-add-provider.png)
![UX-04](assets/ux-04-add-models.png)

一个弹窗两步，替代「添加渠道」「选择并配置模型」两个弹窗。

1. 选提供商，地址与认证自动填好，只填密钥；「连接其他 OpenAI 兼容服务」展开地址字段。已连接的提供商直接进第 2 步。
2. 候选按用途分组，能力同列展示，**默认不勾选**（dsh 同样不预选）。未识别的模型必须选用途才能添加（UX-07）。没有默认对话模型时，底部要求选定一个；已有时保持不变。

提供商预设扩展：阿里云百炼、火山方舟、硅基流动、OpenRouter 等，地址取自资料库。

### UX-05 详情抽屉

![UX-05](assets/ux-05-detail.png)

点行打开非模态抽屉。能力每行右侧写来源；推断值顶部说明。「修改」进入可编辑态，改过的字段来源变为 `manual`。思考配置、生成参数、服务限制沿用现有 `ModelThinkingFields` 与 `ProfileFields` 的字段。

### UX-06 提供商页

![UX-06](assets/ux-06-providers.png)

只管连接与资料库，不重复模型列表（§4.1）。错误三段式。

### UX-07 状态

![UX-07](assets/ux-07-states.png)

### UX-08 窄窗

![UX-08](assets/ux-08-narrow.png)

用容器查询，窄于 640px 时列收进第二行，长 ID 单行省略，完整值进 `title`。

### UX-09 输入框菜单与运动

![UX-09](assets/ux-09-menu-motion.png)

菜单行尾只显示上下文与「思考」。抽屉：220ms `cubic-bezier(.2,0,0,1)` 自右入，内容延迟 50ms 淡入 120ms；160ms `cubic-bezier(.4,0,1,1)` 退出。减少动态效果：无位移，靠左缘描边与行高亮表达从属。

## 四、交互约定

- **入口**：设置 → 模型；引导页复用同一组件；输入框菜单「模型设置」。
- **取消与返回**：弹窗第 2 步可回第 1 步，表单保留。取消不写盘（探测不落盘）。抽屉 Esc 关闭，焦点回到来源行；弹窗焦点回到「添加模型」。
- **破坏性操作**：删除模型、删除提供商沿用现有确认与影响说明。用途变更破坏引用时走既有 `confirmedIncompatibleReferences`。
- **权限**：密钥只写不读，列表仅返回状态。凭据边界规则不变：改地址或认证必须重填或清除密钥。
- **并发**：读取中可取消；过期响应丢弃（沿用 `catalogRequest` 序号）。

## 五、验收映射

| 屏幕      | 场景（见 spec）                          | 主题与形态        |
| --------- | ---------------------------------------- | ----------------- |
| UX-01     | 模型库分组、筛选、来源标记               | 亮 / 暗           |
| UX-02     | 存量不改写、确认后补全                   | 亮 / 暗           |
| UX-03、04 | 添加全流程、未识别、默认模型             | 亮 / 暗，键盘可达 |
| UX-05     | 来源展示、手动覆盖、思考未启用           | 亮 / 暗，焦点返回 |
| UX-06     | 读取失败三段式、资料库更新               | 亮 / 暗           |
| UX-07     | 空 / 读取中 / 两种失败 / 未识别 / 无结果 | 亮                |
| UX-08     | 窄窗、长 ID                              | 窄窗              |
| UX-09     | 菜单能力、运动三帧、减少动态效果         | 亮 / 暗           |
