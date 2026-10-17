# 设计：网页访问插件的配置页与搜索结果卡

> 屏幕编号 S-WEB-01 ～ S-WEB-08，**v1，2026-10-16，状态：初稿／待用户确认**。
> 设计源：`assets/web-config-v1.html` + `assets/web-config-v1.js`；`assets/render-web-config.mjs` 用无头 Chromium
> 截图（`PLAYWRIGHT_MODULE` 指向仓内 playwright）。配色直接 `<link>` 真实的
> `packages/topos-app/src/shared/theme/tokens.css`，零颜色字面量；暗色由 `:root[data-scheme='dark']` 切换，
> 是真的暗色渲染。图中地址、档案名、查询词与搜索结果均为示例值。
> 虚线胶囊「设计标注：…」只用于初稿说明，实现中不出现。
> v1 在提交 PR 前经过一轮独立评审，评审发现已并入本版（见 tasks 0.5），不另出版本号。

## 一、现状事实（读源码得出，基线 `origin/main` 10b5d93ff）

### 1.1 配置项与真实语义（`packages/topos-plugin-web/src/`）

| 配置（`config.json` → `extensions["topos.web"]`） | 读它的地方                      | 真实语义                                                                                                                                                                                                                                        |
| ------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proxy`（串，或 `{ url, noProxy[] }`）            | `config.ts` `configuredProxy`   | 给了地址即 `proxySource = 'config'`，HTTP 与 HTTPS 共用这一个地址；`noProxy` 小写化。**优先于环境变量与系统设置**，整组（含例外表）取自同一来源，不跨来源拼。**没有地址时 `noProxy` 整个作废**；地址照收任意串，不校验协议                      |
| （环境变量 `HTTP(S)_PROXY` / `NO_PROXY`）         | `route.ts` `proxySettingsOf`    | 插件配置没给地址时用，`proxySource = 'env'`                                                                                                                                                                                                     |
| （系统设置）                                      | `system-proxy.ts`               | 前两者都没有时才读：macOS `scutil --proxy`、Windows 注册表；进程内缓存 30 秒；Linux 只认环境变量。只配了 PAC → `proxySource = 'none'` 且 `pacOnly = true`；**PAC 不支持**                                                                       |
| `fetch.allowFakeIp`                               | `validate.ts` `classifyAddress` | 对**域名**只影响直连：解析到 `198.18.0.0/15` 时放行而不是报 fake-ip 拦截；经代理时该段交给代理解析（`proxyConnectTarget` 以 `allowFakeIp: true` 判）。对**该段的 IP 字面量地址**，选路之前就按开关判（`route.ts` `routeFor`），经代理也受它约束 |
| `search.baseUrl`                                  | `provider-deepseek.ts`          | 只收 https。渠道 origin 是 `api.deepseek.com`：缺省 `<origin>/anthropic/v1/messages`，有覆盖值用覆盖值；渠道不是 DeepSeek：**必须同时**有 https 覆盖值与 `allowNonDeepseekChannel: true`，否则无端点；覆盖值非 https 一律无端点                 |
| `search.allowNonDeepseekChannel`                  | 同上                            | 用户显式确认把非 DeepSeek 渠道的密钥发往覆盖端点                                                                                                                                                                                                |
| `search.provider`                                 | `runtime.ts` `SEARCH_PROVIDERS` | 只有 `deepseek` 一项；手改成别的值 → `web_search` 不装                                                                                                                                                                                          |

- **生效时机**：运行贡献 `createWebRunContribution` 每轮开始读一次（`readSystemConfig` + 环境 + 系统代理），
  所以保存后**下一轮对话**起生效、无需重启应用；系统代理那一档最多滞后 30 秒（缓存）。
- **`web_search` 装不装**：搜索槽 `topos.web.search` 没绑档案（含 Bearer 渠道缺密钥：宿主的 `availableBindings` 把
  解析不出的绑定当未绑）→ 不装；绑了但推不出端点（上表）或服务商不认识 → 不装，**没有任何地方告诉用户**
  （tasks 5.4 的已知口子）。`auth: 'none'` 的渠道能解析，但调用时 `apiKey` 为空，报「没有可用的密钥」。
- **搜索请求不经代理**：`runtime.ts` 给服务商的是 `deps.fetchImpl ?? fetch`（全局 `fetch`），没有接 `route.ts` 的
  代理 dispatcher，仓内也没有 `setGlobalDispatcher`；Node 22 的全局 `fetch` 不读代理环境变量。代理只作用于
  `web_fetch`。这是事实，界面必须如实写（见 Q2）。

### 1.2 平台已有的通用口子（本 change 只用这些）

- **配置二级页**：插件声明 `slot: "settings"`、`settingsPlacement: "plugin"` 的 surface，平台在卡片上出「配置」，
  二级页 = 平台「模型」一节（仅当有模型槽）+ 插件自己的 surface（`topos-plugin-config-subpage` 裁决 2、3）。
  先例 `@topos/plugin-document-render`：读 / 存 / 重新检测都是插件自己的 control，存走 `mutateSystemConfig`。
  **平台「模型」一节自带「保存」与一条生效时机提示**（`topos-app` `PluginModelSection.tsx`），逐槽调
  `capability.set-model`；它与插件 surface 之间**没有**变更通知（见 §2.1 与已知口子）。
- **卡片状态**：`declares.readiness` 点名一个 control，答 `{ ready } | { ready: false, needsConfig }`，宿主把那句话接在
  模型槽缺口之后并进「已启用，但……」（`topos-plugin-readiness-status`；其 tasks 2.2 就是本插件）。
- **结果卡**：`ExtensionDisplay` 封存描述符（`uiPresentation: { kind: 'descriptor' }`）写进会话日志，回放只读它、不问在线
  插件；`absorbsToolCallId` 让它替换**同一 owner** 的那张工具卡（跨 owner 一律不藏）；正文块是闭集（`text` 含
  `markdown` / `callout`、`fields`、`chips`、`items`……），`markdown` 走 app 自己的渲染器（链接可点、不开原始 HTML）。
  先例 `@topos/plugin-work/src/tool-cards.ts`：`TOOLS_POST_EXECUTE` 拦截 → 写事件 + 发实时帧。
- **为什么不用 `transcript-card` 槽**：那条路是**实时卡实例**——`instance` 只在实时帧上有效、封存一律拒收，
  「实例不进会话日志，重开会话不出现」（`protocol/presentation.ts` `DisplayInstance`）。搜索结果是要回看的记录，
  重开会话就消失不可接受；封存描述符正好满足，且不需要插件带一份界面包。

### 1.3 配置页能否知道「网页搜索绑的是哪个档案、哪个渠道」

`PluginControlContext` 没有「解析本插件模型槽绑定」的面（`models` 只有 `require()`）。但模型文档就在用户级
系统配置里：`readSystemConfig(docs).models`（`bindings` / `profiles` / `channels` / `channelSecrets`）。control 的
`context.runtime` 就是宿主的 `host.process`（`topos-host/src/plugin-platform-context.ts`），`docs` 是同一个
DocStore；本插件的运行贡献今天就在读同一份（`runtime.ts` 的 `readSystemConfig(context.workspace.process.docs)`）。
所以配置页与就绪自报**能力上**用既有口子就能算出搜索状态。

**但这绕开了平台的约定**：`plugin-node-api` 的 `model-binding-access.ts` 规定明文绑定只经 owner-bound 物化器交给
owner。control 自己读整份模型文档（含全部渠道密钥），「只读自己那个槽、密钥不出 control」只是自律，没有机制约束。
「没有新增暴露面」在能力上属实，在约定上不属实。见 Q1。

## 二、信息架构与判据

### 2.1 二级页结构（自上而下，单列）

1. **模型**（平台既有，照实画：选择器 + 生效时机提示 + 自己的「保存」）：「网页搜索」选哪个模型档案。
   槽说明由插件清单提供，本 change 把它缩成「选择用于网页搜索的模型档案。」——原句的「渠道密钥 / 计费 / 只支持
   DeepSeek」会和下方状态行说同一件事，且填了覆盖端点后「发往该渠道的搜索端点」不再成立。
2. **搜索服务**（插件）：一行状态 + 「搜索端点」输入 +（仅当所绑渠道不是 DeepSeek 时）发送密钥的确认。
   节标题不再叫「网页搜索」，避免紧贴在同名的槽标签下面重复。
3. **网络连接**（插件）：一行状态 + 「代理地址」+「不经代理的地址」+「兼容代理软件的 fake-ip 模式」开关。
4. 页尾插件自己的「保存」「放弃更改」，旁注「保存『搜索服务』与『网络连接』两节；上方『模型』一节单独保存」。
   两节一次保存（同一个命名空间，一次 `mutateSystemConfig`）。生效时机只由平台那条提示说一次，插件不再重复。

**一页两个「保存」**是平台既有形态（模型一节自带保存）与插件 surface 叠加的结果；初稿用旁注把作用范围说清，
是否要求平台统一另见 Q6。**状态行在上方模型改选并保存后不会自动重算**（没有跨节通知的口子），只在进入页面、
插件保存成功后重读；初稿里不写「已更新」之类暗示自动刷新的字。

不折叠任何一节（`ux-design-principles` 1.2）。

### 2.2 状态判据：每一节只有一处、穷举

**「搜索服务」状态行**由 control 计算一个枚举（十档，类型穷举、不留缺省档；按表中顺序判，先中先得）：

| 档                          | 判据                                                       | 呈现                                          |
| --------------------------- | ---------------------------------------------------------- | --------------------------------------------- |
| `provider-unknown`          | `search.provider` 不在服务商表里（只可能手改文件）         | ⚠ + 原因 + 「恢复默认搜索服务」按钮（删该键） |
| `unbound`                   | 槽没有可解析的绑定（未指定 / Bearer 渠道缺密钥，宿主同判） | ⚠ 图形 + 「网页搜索当前不可用」+ 原因与下一步 |
| `credential-missing`        | 能解析但密钥为空（`auth: 'none'` 渠道）                    | ⚠ + 指向「设置 → 模型」                       |
| `endpoint-invalid-deepseek` | DeepSeek 渠道、覆盖值非 https                              | ⚠ + 「没有改用默认端点」，可清空恢复默认      |
| `endpoint-invalid-other`    | 非 DeepSeek、覆盖值非 https                                | ⚠ + 「该渠道没有默认端点，清空后仍不可用」    |
| `channel-unsupported`       | 非 DeepSeek、无覆盖                                        | ⚠ + 原因与两条出路                            |
| `confirm-required`          | 非 DeepSeek、https 覆盖、未确认                            | ⚠ + 「勾选下方确认并保存」                    |
| `ready-default`             | DeepSeek 渠道、无覆盖                                      | **不摆标记**，一行说明：发往哪、用谁的密钥    |
| `ready-override`            | DeepSeek 渠道、https 覆盖                                  | 同上，主机后注「您填写的端点」                |
| `ready-other-channel`       | 非 DeepSeek、https 覆盖、已确认                            | 同上                                          |

端点判定**复用** `deepSeekSearchEndpoint`，绑定判定复用 core 的 `boundModelProfile`（与宿主 `availableBindingsOf`
同一判据），不在 control 里另写一份；另加一条对拍用例守住「状态行的 `unbound` = 宿主卡片的未指定」。
就绪自报读同一个枚举：除 `unbound` 与三档 `ready-*` 外都报 `needsConfig`；`unbound` **不报**（宿主的模型槽缺口
已经说了，再说一遍就是同一句话出现两次）。

**「网络连接」状态行**读运行时同一个 `webSettingsOf(...)` 的 `proxySource` + `pacOnly`，再判生效地址的协议，六档：
`config` / `env` / `system` / `none` / `none+pac` / `invalid`（任一来源给出的地址不是 http(s)，undici `ProxyAgent`
不认，例如环境变量里的 `socks5://`）。`none+pac` 与 `invalid` 带 ⚠；直连是缺省，不摆标记；三种「经代理」
写出地址与来源，来源是文字不是颜色。**PAC 不上卡片**：直连可能本来就能用，卡片只说「开着却一定用不了」的事。

**代理地址脱敏**：状态行与读取 control 回传的代理地址一律把 userinfo 换成 `***@`（环境变量与系统代理常带
`user:pass@`）；输入框里显示的也是脱敏值，用户不改这一项时保存保留原值。

### 2.3 不吐内部标识

界面上不出现 `allowFakeIp`、`allowNonDeepseekChannel`、`topos.web.*`、`noProxy`、`WEB_*` 错误码、
`HTTPS_PROXY` 这类键名或变量名：分别写作「兼容代理软件的 fake-ip 模式」「允许将『X』渠道的密钥发送到上方的搜索端点」
「不经代理的地址」「代理环境变量」。「fake-ip」「PAC」保留，因为那是用户在代理软件 / 系统设置里看到的原词，
且各自紧跟一句中文解释。S-WEB-08b 右栏「现状」面板里出现错误码，是为了说明变更前的问题，不是设计。

## 三、屏幕

### S-WEB-01 「插件」页卡片

![S-WEB-01 卡片（亮）](assets/ux-web-config-v1-card-light.png)
![S-WEB-01 卡片（暗）](assets/ux-web-config-v1-card-dark.png)

- 四种状态同一行结构，同一时刻只呈现一种。可用态不摆任何标记。模型摘要栏是平台既有（`CapabilityPane.tsx`）。
- 新增两句来自就绪自报，都是「发生了什么 + 下一步」，下一步指向同一行上真实存在的「配置」按钮。
- **观察到的平台差距（不在本 change 内）**：「未指定模型」那句是宿主既有文案（`plugin-enablement-rpc.ts`
  `needsConfigTextOf`），其中「请在本卡片中选择一个模型档案」已过时——模型选择已迁进二级页。验收时不算本插件偏差。

### S-WEB-02 二级页 · 缺省态

![S-WEB-02 缺省（亮）](assets/ux-web-config-v1-sub-default-light.png)
![S-WEB-02 缺省（暗）](assets/ux-web-config-v1-sub-default-dark.png)

DeepSeek 档案、无覆盖、无代理。两行状态都是缺省档，**没有一个标记**；输入框里的灰字是「留空时实际用什么」
（默认端点的完整地址、「使用环境变量或系统设置」），不是示例。

### S-WEB-03 二级页 · 已配置

![S-WEB-03 已配置（亮）](assets/ux-web-config-v1-sub-configured-light.png)
![S-WEB-03 已配置（暗）](assets/ux-web-config-v1-sub-configured-dark.png)

填了代理地址（脱敏显示）、例外表、自建端点，开了 fake-ip 兼容。状态行说「经代理 … 连接 · 来自此处填写的代理地址」。

### S-WEB-04 二级页 · 不可用态

![S-WEB-04 不可用（亮）](assets/ux-web-config-v1-sub-problems-light.png)
![S-WEB-04 不可用（暗）](assets/ux-web-config-v1-sub-problems-dark.png)

绑了 OpenAI 渠道的档案（搜索不可用）+ 系统只配了 PAC。**端点说明按渠道换写法**：非 DeepSeek 渠道写「该渠道没有默认的
搜索端点……并在下方确认后才能使用」，灰字是「未填写」——不能再说「留空时使用 DeepSeek 的默认端点」。

### S-WEB-05 二级页 · 其他渠道 + 保存校验失败

![S-WEB-05a 待确认 + 代理地址校验失败（亮）](assets/ux-web-config-v1-sub-other-light.png)
![S-WEB-05a 待确认 + 代理地址校验失败（暗）](assets/ux-web-config-v1-sub-other-dark.png)
![S-WEB-05b 已确认 + 例外表校验失败（亮）](assets/ux-web-config-v1-sub-confirmed-light.png)
![S-WEB-05b 已确认 + 例外表校验失败（暗）](assets/ux-web-config-v1-sub-confirmed-dark.png)

- 只有所绑渠道不是 DeepSeek 时才出现确认框（DeepSeek 渠道下这一项没有作用，不摆）。确认框写明后果：
  每次搜索都会用该渠道的密钥向该端点发请求。05b 是勾选后的「可用 · 其他渠道已确认」整页。
- 保存时校验：代理地址须为 `http://` / `https://`（undici `ProxyAgent` 只认这两种）；搜索端点须为 `https://`；
  **填了「不经代理的地址」却没填代理地址时拒收**（那种组合保存了也静默不生效，`config.ts` 没有地址时整组作废）。
  任一不过：输入框描边 + 行内 ✕ 与文字，**整页不落盘**，并明说「本次未保存任何更改」。
  状态行仍反映已保存的值（图中仍是「直接连接」），不预演未保存的输入。
- 「不经代理的地址」示例用公网域名后缀：`localhost` 与私网地址本来就一律不许抓取，写进例外表没有意义。

### S-WEB-06 状态行全集

![S-WEB-06 状态全集（亮）](assets/ux-web-config-v1-states-light.png)
![S-WEB-06 状态全集（暗）](assets/ux-web-config-v1-states-dark.png)

§2.2 两张表的逐档画法（网络六档、搜索十档），供验收逐档对照。

### S-WEB-07 窄窗口（430 宽）

![S-WEB-07 窄窗口（亮）](assets/ux-web-config-v1-narrow-light.png)

单列：说明在上、控件在下；返回按钮只留「‹」，面包屑仍在。

### S-WEB-08 对话中的搜索结果卡

![S-WEB-08a 收起 → 展开（亮）](assets/ux-web-config-v1-chat-light.png)
![S-WEB-08a 收起 → 展开（暗）](assets/ux-web-config-v1-chat-dark.png)
![S-WEB-08b 其余状态与现状对照（亮）](assets/ux-web-config-v1-chat-states-light.png)
![S-WEB-08b 其余状态与现状对照（暗）](assets/ux-web-config-v1-chat-states-dark.png)

- **三档密度**：卡片是「动作」档的一行——`搜索网页` + 摘要「查询词（以、相连）· N 个来源」；
  缺省收起（`initiallyExpanded: false`）。展开是「证据」档：来源编号列表，每条「标题（链接）」+ 一行
  「域名 · 发布日期」。结论（助手的回答）不在卡里。
- **不放进卡里的东西**：服务商的摘要回答（那是给模型的素材，助手的回答才是结论，两份同时出现就是同一件事说两遍）、
  外部内容前缀与引用要求（写给模型的话）、摘要句（`snippet` 每条最多 300 字，8 条会撑破描述符 4000 字正文上限，
  且证据档只需要「凭什么」——链接本身）。
- **状态**：成功是缺省，不摆标记；失败 = ✕ + 「失败」+ 失败色 + `callout` 三段式说明（**不出现错误码**，也不转述写给
  模型的那句）；已取消 = ■ + 「已取消」；空 = 摘要写「未找到结果」、无正文；截断 = 列表末尾「结果较多，此处只保留了
  前 8 条」（降级看得见，且不指向不存在的「查看更多」）。形状 + 文字 + 颜色三重表达，状态值只读描述符的 `status` 一处。
- **进行中**：吸收发生在执行之后，执行期间仍是平台通用工具行；入参是数组，清单的摘要规格（只取顶层**字符串**字段）
  给不出摘要，所以那一行只有「搜索网页 · 进行中」。这是既有口子的边界，如实保留。
- **运动**：外壳是平台的过程卡（`ProcessShell`），本 change **不改**它。①–③ 标注的是它今天的行为：点击或 Enter / Space
  触发，该行钉住不动，列表从行下沿长出、收回同一条边，时长取 `--motion`（160ms ease）。
  **观察到的平台差距（不在本 change 内）**：`ux-design-principles` §3.1 的表是展开 180–240ms / 收起更快 / 内容延迟淡入，
  而 `ProcessShell` 收放同为 160ms、箭头靠旋转；减少动态效果下 `--motion` 设为 0.01ms，箭头仍是旋转后的终态，
  不是 §3.3 要求的换字形（▸ / ▾）。图中「减少动态效果」一格**标明是目标形态、非本 change 验收**，落地要改平台组件，另立项。
- **回放与命令行**：卡片写成封存描述符的会话扩展事件（`modelProjection: none`），回放只读日志、插件停用后照样还原；
  命令行没有这张卡的专门画法，按描述符的 `title` / `summary` 通用降级。

### 3.1 结果卡的数据从哪来（实现约束，非界面）

拦截点 `TOOLS_POST_EXECUTE` 拿得到的只有 `payload.call`（含 `callId` 与入参 `queries`）与
`outcome.result.output` 文本；工具执行时不知道自己的 `callId`；`output` 还可能已被上下文插件的溢出策略改写。
而 `WEB_PROVIDER_ERROR` 一个码混装了「凭据被拒（401/403）」「其他 HTTP 状态」「回包里没有结果块」「解析域名失败」
几种情况，光看码给不出「搜索服务拒绝了凭据」这种句子。因此：

- **结构化结果走插件内的侧通道，不解析渲染后的正文**：拦截器在 `next()` 外包一层插件私有的 `AsyncLocalStorage`
  槽，`web_search` 执行时把结构化结果（来源列表、截断标记、失败类别）写进当前槽；拦截器拿到同一个槽即同一个
  `callId`。实现第一步先用例验证「执行在 `next()` 的异步上下文里」这一前提；不成立就退回「不发卡、保留通用工具行」，
  **不**去解析正文。槽里没有东西（例如输出被别处改写、执行没走到写入）一律不发卡。
- **失败类别由插件内部细分**：`WebError` 增加插件私有的 `reason`（凭据被拒 / 服务返回错误状态 / 服务回包无法识别 /
  超时 / 网络失败 / 已取消），`WEB_*` 码与写给模型的正文不变。界面句子按 `reason` 查表，表只住在插件里。
  「回包里没有结果块」归「服务回包无法识别」（失败），**不是**「未找到结果」（空）。
- 与上下文插件溢出策略的先后顺序不影响上述方案（侧通道不读 `output`），实现时仍要用一条用例钉住。

## 四、交互约定

| 项         | 约定                                                                                                                                                            |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 入口       | 打开「插件」页，在「内置插件」一组中点击「网页访问」的「配置」（平台既有入口；「插件」页已没有同名页签）                                                        |
| 目标动作   | 让网页搜索可用；让抓取网页走对代理                                                                                                                              |
| 主流程     | 看两行状态 → 改模型（平台一节，单独保存）或改插件两节 → 插件「保存」→ 状态行按新值重读一次                                                                      |
| 取消与返回 | 「放弃更改」恢复插件两节为已保存的值；左上「‹ 插件」返回列表，未保存的输入丢弃，不弹确认（非破坏性，与 S-DR-02 一致）                                           |
| 空 / 加载  | 首次读取期间两行状态处显示「正在读取当前设置」，字段不可编辑；读取失败显示三段式错误与「重试」（本初稿未单独画）                                                |
| 错误       | 保存校验失败见 S-WEB-05；写配置文件失败：「设置未保存。配置文件无法写入（原因）。请检查该文件的权限后重试。」                                                   |
| 禁用       | 插件停用时平台禁用「配置」（既有）；页内不摆不相关的控件——确认框只在非 DeepSeek 渠道出现                                                                        |
| 权限范围   | 只写 `extensions["topos.web"]` 本插件命名空间；读模型绑定只读 `topos.web.search` 一个槽，密钥与代理口令不出 control                                             |
| 破坏性操作 | 无。「允许发送密钥」是授权动作，用勾选 + 后果说明表达，不用弹窗                                                                                                 |
| 键盘       | Tab 顺序：模型选择 → 模型「保存」（平台）→ 搜索端点 →（确认框）→ 代理地址 → 不经代理的地址 → fake-ip 开关 → 保存 → 放弃更改；Esc 不关闭整页（与既有二级页一致） |
| 结果卡键盘 | 平台既有：行是按钮，Enter / Space 开合；来源链接可 Tab 到达，在系统浏览器中打开                                                                                 |

## 五、验收映射

| 屏幕     | 行为场景（`specs/web-plugin-settings-ui/spec.md`） | 主题    | 窄窗口       | 键盘 / 焦点        |
| -------- | -------------------------------------------------- | ------- | ------------ | ------------------ |
| S-WEB-01 | R3 就绪自报 / 不报 `unbound`                       | 亮 / 暗 | 沿用卡片折行 | 无新增焦点         |
| S-WEB-02 | R1 读取、R2 缺省档不摆标记                         | 亮 / 暗 | S-WEB-07     | 上表 Tab 顺序      |
| S-WEB-03 | R1 保存、R2 来源文字与脱敏                         | 亮 / 暗 | S-WEB-07     | 同上               |
| S-WEB-04 | R2 不可用档、PAC 档、端点说明按渠道                | 亮 / 暗 | S-WEB-07     | 同上               |
| S-WEB-05 | R1 校验失败整页不落盘、确认框出现条件与勾选态      | 亮 / 暗 | S-WEB-07     | 错误项可被读屏读到 |
| S-WEB-06 | R2 两张表穷举                                      | 亮 / 暗 | —            | —                  |
| S-WEB-08 | R4 结果卡各状态、吸收、回放（减少动态效果格豁免）  | 亮 / 暗 | 沿用转录     | 平台既有           |

长文本：档案名、端点地址超长时单行省略，完整值在 `title` 与读屏名里；状态行允许折行。

## 六、待用户裁决

- **Q1 配置页如何知道搜索绑的是哪个档案、哪个渠道。** 推荐：control 读 `readSystemConfig(context.runtime.docs).models`，
  只取 `topos.web.search` 一个槽，用 `boundModelProfile` + `deepSeekSearchEndpoint` 判档，只把档案名、渠道名、端点主机与
  判定枚举交给界面；用例守住「返回值里不出现密钥字段」与「与宿主判据对拍」，并做变异检验。
  **代价如实说**：这绕开了「明文绑定只经 owner-bound 物化器交给 owner」的约定（§1.3），约束只靠插件自律。
  否决的备选：(a) 运行时把「最近一次装配看到的搜索状态」写进插件自己的文档——首次对话前没有值、且会过期；
  (b) 平台给 control 加「解析本插件模型槽、只回非机密摘要」的面——是平台改动，眼下没有第二个消费者，不满足零侵入判据。
  若您认为约定比零侵入更重要，选 (b) 需要另起平台 change。
- **Q2 搜索请求不经代理。** 事实如 §1.1：代理只作用于抓取。初稿如实写了「搜索请求直接发往搜索端点，不经下方『网络连接』中
  的代理」。要不要让搜索也走同一套代理（行为变更，影响「代理地址」一项的含义），请裁决；若要，另起实现任务，那句话随之改。
- **Q3 fake-ip 兼容的风险句**：初稿写了「开启后，指向内部网络的网址也可能经代理软件被访问」（上游 design §3.5「代理路径的残余
  风险」的面向用户版）。是否保留这句、或进一步在开启时要求勾选确认。
- **Q4 结果卡不显示摘要句与服务商摘要回答**（理由见 S-WEB-08）。若希望每条来源下有一行摘要，需接受截到约 60 字/条。
- **Q5 状态行不提供「重新检测」按钮**：系统代理缓存 30 秒、配置每轮重读，重新进入页面即重算。若希望有显式按钮，
  需要清系统代理缓存的 control（插件内即可做）。
- **Q6 一页两个「保存」**：平台「模型」一节自带保存，插件两节另有保存（§2.1）。初稿用旁注说明作用范围；若希望整页
  只有一个保存，需要平台二级页框架提供统一保存的口子，是平台改动，另起。
