# 设计：网页访问插件的配置页与搜索结果卡

> 屏幕编号 S-WEB-01 ～ S-WEB-08，**v1，2026-10-16，状态：初稿／待用户确认**。
> 设计源：`assets/web-config-v1.html` + `assets/web-config-v1.js`；`assets/render-web-config.mjs` 用无头 Chromium
> 截图（`PLAYWRIGHT_MODULE` 指向仓内 playwright）。配色直接 `<link>` 真实的
> `packages/topos-app/src/shared/theme/tokens.css`，零颜色字面量；暗色由 `:root[data-scheme='dark']` 切换，
> 是真的暗色渲染。图中地址、档案名、查询词与搜索结果均为示例值。
> 虚线胶囊「设计标注：…」只用于初稿说明，实现中不出现。

## 一、现状事实（读源码得出，基线 `origin/main` 10b5d93ff）

### 1.1 配置项与真实语义（`packages/topos-plugin-web/src/`）

| 配置（`config.json` → `extensions["topos.web"]`） | 读它的地方                      | 真实语义                                                                                                                                                                                                                        |
| ------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proxy`（串，或 `{ url, noProxy[] }`）            | `config.ts` `configuredProxy`   | 给了地址即 `proxySource = 'config'`，HTTP 与 HTTPS 共用这一个地址；`noProxy` 小写化。**优先于环境变量与系统设置**，整组（含例外表）取自同一来源，不跨来源拼                                                                     |
| （环境变量 `HTTP(S)_PROXY` / `NO_PROXY`）         | `route.ts` `proxySettingsOf`    | 插件配置没给地址时用，`proxySource = 'env'`                                                                                                                                                                                     |
| （系统设置）                                      | `system-proxy.ts`               | 前两者都没有时才读：macOS `scutil --proxy`、Windows 注册表；进程内缓存 30 秒；Linux 只认环境变量。只配了 PAC → `proxySource = 'none'` 且 `pacOnly = true`；**PAC 不支持**                                                       |
| `fetch.allowFakeIp`                               | `validate.ts` `classifyAddress` | 只影响**直连**路径：解析到 `198.18.0.0/15` 时放行而不是报 fake-ip 拦截。经代理时该段本来就交给代理解析（`route.ts` `proxyConnectTarget` 以 `allowFakeIp: true` 判），开关不起作用                                               |
| `search.baseUrl`                                  | `provider-deepseek.ts`          | 只收 https。渠道 origin 是 `api.deepseek.com`：缺省 `<origin>/anthropic/v1/messages`，有覆盖值用覆盖值；渠道不是 DeepSeek：**必须同时**有 https 覆盖值与 `allowNonDeepseekChannel: true`，否则无端点；覆盖值非 https 一律无端点 |
| `search.allowNonDeepseekChannel`                  | 同上                            | 用户显式确认把非 DeepSeek 渠道的密钥发往覆盖端点                                                                                                                                                                                |
| `search.provider`                                 | `runtime.ts` `SEARCH_PROVIDERS` | 只有 `deepseek` 一项                                                                                                                                                                                                            |

- **生效时机**：运行贡献 `createWebRunContribution` 每轮开始读一次（`readSystemConfig` + 环境 + 系统代理），
  所以保存后**下一轮对话**起生效、无需重启应用；系统代理那一档最多滞后 30 秒（缓存）。
- **`web_search` 装不装**：搜索槽 `topos.web.search` 没绑档案（含渠道缺密钥：宿主的 `availableBindings` 把
  解析不出的绑定当未绑）→ 不装；绑了但推不出端点（上表）→ 不装，**没有任何地方告诉用户**（tasks 5.4 的已知口子）。
- **搜索请求不经代理**：`provider-deepseek.ts` 用的是 `deps.fetchImpl ?? fetch`（全局 `fetch`），没有接
  `route.ts` 的代理 dispatcher。代理只作用于 `web_fetch`。这是事实，界面必须如实写（见 Q2）。

### 1.2 平台已有的通用口子（本 change 只用这些）

- **配置二级页**：插件声明 `slot: "settings"`、`settingsPlacement: "plugin"` 的 surface，平台在卡片上出「配置」，
  二级页 = 平台「模型」一节（仅当有模型槽）+ 插件自己的 surface（`topos-plugin-config-subpage` 裁决 2、3）。
  先例 `@topos/plugin-document-render`：读 / 存 / 重新检测都是插件自己的 control，存走 `mutateSystemConfig`。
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
系统配置里：`readSystemConfig(docs).models`（`bindings` / `profiles` / `channels`）——**本插件的运行贡献今天就在
读同一份**（`runtime.ts` 的 `readSystemConfig(context.workspace.process.docs)`）。control 的
`context.runtime.docs` 是同一个 DocStore。所以配置页与就绪自报**用既有口子就能算出**搜索状态，只读本插件自己那个
槽（`topos.web.search`），密钥不出 control（返回给界面的只有档案名、渠道名、端点主机与一个判定枚举）。见 Q1。

## 二、信息架构与判据

### 2.1 二级页结构（自上而下，单列）

1. **模型**（平台既有，不改）：「网页搜索」选哪个模型档案。
2. **网页搜索**（插件）：一行状态 + 「搜索端点」输入 +（仅当所绑渠道不是 DeepSeek 时）发送密钥的确认。
   放在「模型」紧下方，因为它是对上方那个选择的**后果说明**。
3. **网络连接**（插件）：一行状态 + 「代理地址」+「不经代理的地址」+「兼容代理软件的 fake-ip 模式」开关。
4. 页尾「保存」「放弃更改」。整页一次保存（写同一个命名空间，一次 `mutateSystemConfig`）。

不折叠任何一节（`ux-design-principles` 1.2）；六个字段、两行状态，一屏放得下。

### 2.2 状态判据：每一节只有一处、穷举

**「网页搜索」状态行**由 control 计算一个枚举（七档，类型穷举、不留缺省档）：

| 档                    | 判据                                                      | 呈现                                          |
| --------------------- | --------------------------------------------------------- | --------------------------------------------- |
| `unbound`             | 槽没有可解析的绑定（未指定 / 渠道缺密钥，与宿主同一判据） | ⚠ 图形 + 「网页搜索当前不可用」+ 原因与下一步 |
| `ready-default`       | DeepSeek 渠道、无覆盖                                     | **不摆标记**，一行说明：发往哪、用谁的密钥    |
| `ready-override`      | DeepSeek 渠道、https 覆盖                                 | 同上，主机后注「您填写的端点」                |
| `ready-other-channel` | 非 DeepSeek、https 覆盖、已确认                           | 同上                                          |
| `channel-unsupported` | 非 DeepSeek、无覆盖                                       | ⚠ + 原因与两条出路                            |
| `confirm-required`    | 非 DeepSeek、https 覆盖、未确认                           | ⚠ + 「勾选下方确认并保存」                    |
| `endpoint-invalid`    | 覆盖值非 https（只可能来自手改文件；界面保存时就拒）      | ⚠ + 「没有改用默认端点」                      |

判定**复用** `deepSeekSearchEndpoint` 这一个函数（不在 control 里另写一份），就绪自报也读同一个枚举：
`channel-unsupported` / `confirm-required` / `endpoint-invalid` 三档报 `needsConfig`；`unbound` **不报**（宿主的
模型槽缺口已经说了，再说一遍就是同一句话出现两次）。

**「网络连接」状态行**直接读 `webSettingsOf(...)` 的 `proxySource` + `pacOnly`（运行时用的同一个函数），五档：
`config` / `env` / `system` / `none` / `none+pac`。只有 `none+pac` 带 ⚠；直连是缺省，不摆标记；三种「经代理」
写出地址与来源，来源是文字不是颜色。**PAC 不上卡片**：直连可能本来就能用，卡片只说「开着却一定用不了」的事。

### 2.3 不吐内部标识

界面上不出现 `allowFakeIp`、`allowNonDeepseekChannel`、`topos.web.*`、`noProxy`、`WEB_*` 错误码、
`HTTPS_PROXY` 这类键名或变量名：分别写作「兼容代理软件的 fake-ip 模式」「允许将『X』渠道的密钥发送到上方的搜索端点」
「不经代理的地址」「代理环境变量」。「fake-ip」「PAC」保留，因为那是用户在代理软件 / 系统设置里看到的原词，
且各自紧跟一句中文解释。

## 三、屏幕

### S-WEB-01 「插件」页卡片

![S-WEB-01 卡片（亮）](assets/ux-web-config-v1-card-light.png)
![S-WEB-01 卡片（暗）](assets/ux-web-config-v1-card-dark.png)

- 四种状态同一行结构，同一时刻只呈现一种。可用态不摆任何标记。
- 「未指定模型」那句是宿主既有文案（`plugin-enablement-rpc.ts` `needsConfigTextOf`），本 change 不改。
- 新增两句来自就绪自报，都是「发生了什么 + 下一步」，下一步指向同一行上真实存在的「配置」按钮。

### S-WEB-02 二级页 · 缺省态

![S-WEB-02 缺省（亮）](assets/ux-web-config-v1-sub-default-light.png)
![S-WEB-02 缺省（暗）](assets/ux-web-config-v1-sub-default-dark.png)

DeepSeek 档案、无覆盖、无代理。两行状态都是缺省档，**没有一个标记**；输入框里的灰字是「留空时实际用什么」
（默认端点的完整地址、「使用环境变量或系统设置」），不是示例。

### S-WEB-03 二级页 · 已配置

![S-WEB-03 已配置（亮）](assets/ux-web-config-v1-sub-configured-light.png)
![S-WEB-03 已配置（暗）](assets/ux-web-config-v1-sub-configured-dark.png)

填了代理地址、例外表、自建端点，开了 fake-ip 兼容。状态行说「经代理 … 连接 · 来自此处填写的代理地址」。

### S-WEB-04 二级页 · 不可用态

![S-WEB-04 不可用（亮）](assets/ux-web-config-v1-sub-problems-light.png)
![S-WEB-04 不可用（暗）](assets/ux-web-config-v1-sub-problems-dark.png)

绑了 OpenAI 渠道的档案（搜索不可用）+ 系统只配了 PAC。端点框的灰字换成「未填写（该渠道没有默认搜索端点）」——
非 DeepSeek 渠道留空就是没有端点，不能再显示 DeepSeek 的默认地址误导用户。

### S-WEB-05 二级页 · 其他渠道待确认 + 保存校验失败

![S-WEB-05 待确认与校验错误（亮）](assets/ux-web-config-v1-sub-other-light.png)

- 只有所绑渠道不是 DeepSeek 时才出现确认框（DeepSeek 渠道下这一项没有作用，不摆）。确认框写明后果：
  每次搜索都会用该渠道的密钥向该端点发请求。
- 保存时校验：代理地址须为 `http://` / `https://`（undici `ProxyAgent` 只认这两种）、搜索端点须为 `https://`、
  例外表逐项非空。任一不过：输入框描边 + 行内 ✕ 与文字，**整页不落盘**，并明说「本次未保存任何更改」。
  状态行仍反映已保存的值（图中仍是「直接连接」），不预演未保存的输入。

### S-WEB-06 状态行全集

![S-WEB-06 状态全集（亮）](assets/ux-web-config-v1-states-light.png)
![S-WEB-06 状态全集（暗）](assets/ux-web-config-v1-states-dark.png)

§2.2 两张表的逐档画法，供验收逐档对照。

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
- **状态**：成功是缺省，不摆标记；失败 = ✕ + 「失败」+ 失败色 + `callout` 三段式说明（按错误类别由插件给出面向
  用户的句子，**不出现错误码**，也不转述写给模型的那句）；已取消 = ■ + 「已取消」；空 = 摘要写「未找到结果」、
  无正文；截断 = 列表末尾「结果较多，此处只保留了前 8 条」（降级看得见，且不指向不存在的「查看更多」）。
  形状 + 文字 + 颜色三重表达，状态值只读描述符的 `status` 一处。
- **进行中**：吸收发生在执行之后，执行期间仍是平台通用工具行；入参是数组，清单的摘要规格（只取顶层**字符串**字段）
  给不出摘要，所以那一行只有「搜索网页 · 进行中」。这是既有口子的边界，如实保留。
- **运动**：外壳是平台的 `ProcessShell`，本 change **不改**它。三帧标注的是它今天的行为：点击或 Enter / Space 触发，
  该行钉住不动，列表从行下沿长出、收回同一条边，时长取 `--motion`（160ms ease）。
  **观察到的平台差距（不在本 change 内）**：`ux-design-principles` §3.1 的表是展开 180–240ms / 收起更快 / 内容延迟淡入，
  而 `ProcessShell` 收放同为 160ms、箭头靠旋转；减少动态效果下 `--motion` 设为 0.01ms，箭头仍是旋转后的终态，
  不是 §3.3 要求的换字形（▸ / ▾）。图中「减少动态效果」一格画的是 §3.3 的目标形态，落地要改平台组件，另立项。
- **回放与命令行**：卡片写成封存描述符的会话扩展事件（`modelProjection: none`），回放只读日志、插件停用后照样还原；
  命令行没有这张卡的专门画法，按描述符的 `title` / `summary` 通用降级。

## 四、交互约定

| 项         | 约定                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 入口       | 打开「插件」页的「插件」页签，在「内置插件」一组中点击「网页访问」的「配置」（平台既有入口）                                                     |
| 目标动作   | 让网页搜索可用；让抓取网页走对代理                                                                                                               |
| 主流程     | 看两行状态 → 改字段 → 保存 → 状态行按新值重算（保存成功后重读一次）                                                                              |
| 取消与返回 | 「放弃更改」恢复为已保存的值；左上「‹ 插件」返回列表，未保存的输入丢弃，不弹确认（非破坏性，与 S-DR-02 一致）                                    |
| 空 / 加载  | 首次读取期间两行状态处显示「正在读取当前设置」，字段不可编辑；读取失败显示三段式错误与「重试」                                                   |
| 错误       | 保存校验失败见 S-WEB-05；写配置文件失败：「设置未保存。配置文件无法写入（原因）。请检查该文件的权限后重试。」                                    |
| 禁用       | 插件停用时平台禁用「配置」（既有）；页内不摆禁用控件——不相关的确认框直接不出现                                                                   |
| 权限范围   | 只写 `extensions["topos.web"]` 本插件命名空间；读模型绑定只读 `topos.web.search` 一个槽，密钥不出 control                                        |
| 破坏性操作 | 无。「允许发送密钥」是授权动作，用勾选 + 后果说明表达，不用弹窗                                                                                  |
| 键盘       | Tab 顺序：模型选择（平台）→ 搜索端点 →（确认框）→ 代理地址 → 不经代理的地址 → fake-ip 开关 → 保存 → 放弃更改；Esc 不关闭整页（与既有二级页一致） |
| 结果卡键盘 | 平台既有：行是按钮，Enter / Space 开合；来源链接可 Tab 到达，在系统浏览器中打开                                                                  |

## 五、验收映射

| 屏幕     | 行为场景（`specs/web-plugin-settings-ui/spec.md`） | 主题    | 窄窗口       | 键盘 / 焦点        |
| -------- | -------------------------------------------------- | ------- | ------------ | ------------------ |
| S-WEB-01 | R3 就绪自报三档 / 不报 `unbound`                   | 亮 / 暗 | 沿用卡片折行 | 无新增焦点         |
| S-WEB-02 | R1 读取、R2 缺省档不摆标记                         | 亮 / 暗 | S-WEB-07     | 上表 Tab 顺序      |
| S-WEB-03 | R1 保存、R2 来源文字                               | 亮 / 暗 | S-WEB-07     | 同上               |
| S-WEB-04 | R2 不可用档、PAC 档                                | 亮 / 暗 | S-WEB-07     | 同上               |
| S-WEB-05 | R1 校验失败整页不落盘、确认框出现条件              | 亮      | S-WEB-07     | 错误项可被读屏读到 |
| S-WEB-06 | R2 两张表穷举                                      | 亮 / 暗 | —            | —                  |
| S-WEB-08 | R4 结果卡各状态、吸收、回放                        | 亮 / 暗 | 沿用转录     | 平台既有           |

长文本：档案名、端点地址超长时单行省略，完整值在 `title` 与读屏名里；状态行允许折行。

## 六、待用户裁决

- **Q1 配置页如何知道搜索绑的是哪个档案、哪个渠道。** 推荐：control 读 `readSystemConfig(context.runtime.docs).models`，
  只取 `topos.web.search` 一个槽，用 `deepSeekSearchEndpoint` 判档，只把档案名、渠道名、端点主机与判定枚举交给界面。
  理由：本插件的运行贡献今天就读同一份配置（含模型文档），没有新增暴露面；不需要平台新口子。
  否决的备选：(a) 运行时把「最近一次装配看到的搜索状态」写进插件自己的文档——首次对话前没有值、且会过期；
  (b) 平台给 control 加「解析本插件模型槽」的面——是平台改动，眼下没有第二个消费者，不满足零侵入判据。
- **Q2 搜索请求不经代理。** 事实如 §1.1：代理只作用于抓取。初稿如实写了「搜索请求直接发往搜索端点，不经下方的代理」。
  要不要让搜索也走同一套代理（行为变更，影响「代理地址」一项的含义），请裁决；若要，另起实现任务，初稿那句话随之改。
- **Q3 fake-ip 兼容的风险句**：初稿写了「开启后，指向内部网络的网址也可能经代理软件被访问」（design §3.5「代理路径的残余
  风险」的面向用户版）。是否保留这句、或进一步在开启时要求勾选确认。
- **Q4 结果卡不显示摘要句与服务商摘要回答**（理由见 S-WEB-08）。若希望每条来源下有一行摘要，需接受截到约 60 字/条。
- **Q5 状态行不提供「重新检测」按钮**：系统代理缓存 30 秒、配置每轮重读，重新进入页面即重算。若希望有显式按钮，
  需要清系统代理缓存的 control（插件内即可做）。
