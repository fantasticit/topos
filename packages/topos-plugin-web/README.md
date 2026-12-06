# @topos/plugin-web — 网页访问

为 agent 提供网页搜索与网页抓取两件工具：`web_fetch` 抓取指定网页并转成正文，`web_search` 经已绑定的模型档案所在渠道检索网页。两件工具共用同一套代理选择与地址校验；搜索端点、代理与 fake-ip 放行可在「插件」页的配置页中修改。本插件不提供系统提示词节，说明写在工具描述与结果前缀里（`test/no-prompt-section.test.ts`）。

## 能力

- **工具**（2 件，共用同一个 owner-bound 工具贡献）：
  - `web_fetch` — 抓取指定 URL 的正文。总是装配，不依赖搜索服务商。超时 30 秒、响应上限 5 MB、同站跳转最多 5 次；HTML 在 worker 线程中转换，正文超过 100 000 字符截断（`src/fetch.ts`、`src/fetch-tool.ts`）。
  - `web_search` — 搜索网页，缺省最多返回 8 条结果、超时 30 秒（`src/search-merge.ts`、`src/search-tool.ts`）。**只在模型槽 `topos.web.search` 绑定了档案且推得出搜索端点时装配**，判据只有 `searchServiceOf` 一处（`src/runtime.ts`）。
- **控制方法（control）**：
  - `web.readiness` — 就绪自报（`declares.readiness.status`），只读用户级配置、不发网络请求；判据与配置页「搜索服务」状态行同一个枚举。
  - `web.settings.read` / `web.settings.save` — 读取、保存配置页的表单；保存时逐项校验（端点须为 https、代理须为 http、未填代理时不得填例外表），任一项不通过则整页不写入。
  - `web.settings.reset-provider` — 删除用户手改出来的、无法识别的搜索服务商。
- **界面（surface）**：`web-settings`，slot `settings`，`settingsPlacement: plugin`，即「插件」页「网页访问」卡片的「配置」二级页。
- **事件**：三条审计用的插件扩展事件，`modelProjection` 与 `uiPresentation` 均封存为 `none`，只记录查询词、URL、状态码、字节数等，不含响应正文（`src/events.ts`）：
  - `plugin.p_QHRvcG9zL3BsdWdpbi13ZWI.fetch` — 每次抓取；
  - `plugin.p_QHRvcG9zL3BsdWdpbi13ZWI.search` — 每次搜索；
  - `plugin.p_QHRvcG9zL3BsdWdpbi13ZWI.search-request` — 每次发往搜索端点的请求。
- **拦截器**：`web-search-card` — `web_search` 的结果卡。搜索收尾后写一条会话扩展事件并封存描述符，替换同一调用的通用工具卡；卡片只列来源（标题链接、域名与发布日期），失败时按失败类别给出说明。取不到结构化结果时保留通用工具行，不改变工具结局（`src/search-card.ts`）。
- **运行贡献**：`web-runtime` — 每轮开始时读出用户配置与代理设置，放进本轮配置口袋的 `topos.web` 键，供工具贡献求值时读取；凭据不进入配置口袋。

## 启用与依赖

- 能力键 `web`，`defaultEnabled: true`。
- 发行：出现在 `distribution/topos-plugin-bundles.json` 的 `cli` 与 `desktop` 两个 profile，`trusted: true`、`removable: false`，`nativeCapabilities` 为空。
- `requires` 与 `dependencies` 均为空。
- 模型槽 `topos.web.search`（「网页搜索」）：要求 `purpose: chat` 的模型档案。未绑定时只装配 `web_fetch`；就绪自报此时回答就绪，「尚未指定」的提示由平台按模型槽给出。
- 搜索服务商：目前只有 `deepseek` 一个（`SEARCH_PROVIDERS`，缺省值）。所选档案不属于 DeepSeek 渠道且未填写搜索端点时，`web_search` 不装配，`web_fetch` 不受影响；填写端点后，非 DeepSeek 渠道还须显式确认 `allowNonDeepseekChannel`，才会把该渠道的密钥发往该端点。

## 配置

用户级 `config.json` 的 `extensions["topos.web"]`。除 `search.provider` 外，各项都可在「插件」页「网页访问」的「配置」中修改（`openspec/changes/topos-web-config-ui`）：

```json
{
  "proxy": { "url": "http://127.0.0.1:7890", "noProxy": ["localhost"] },
  "search": { "provider": "deepseek", "baseUrl": "https://…", "allowNonDeepseekChannel": false },
  "fetch": { "allowFakeIp": false }
}
```

- `proxy` 也可以直接写成一个地址串。全部字段可缺省；形状不对的字段按缺省处理，不报错（`src/config.ts`）。
- 代理优先级：插件配置 > 环境变量（`HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY`）> 系统设置（macOS `scutil --proxy`、Windows 注册表 `HKCU\…\Internet Settings`；其余平台只认环境变量）。取第一个给出代理地址的来源，整组（含例外表）都用它的，不跨来源拼接。系统设置的读取结果在进程内缓存 30 秒（`src/system-proxy.ts`）。
- 网页搜索与网页抓取走同一套代理与地址校验（同一个 `routeFor`）。唯一的例外：用户填写的搜索端点可以解析到企业内网私网段（RFC 1918 与 IPv6 ULA，`src/search-gateway.ts`）；回环、链路本地等仍拒绝，缺省 DeepSeek 端点与 `web_fetch` 不受影响。

## 限制与注意事项

- 自动代理配置脚本（PAC）不支持；系统只配了 PAC 时如实报告，需要用户填写代理地址。
- 以下摘自 `openspec/changes/topos-web-config-ui/tasks.md`「已知口子」：
  - 执行期间 `web_search` 的通用工具行没有摘要（清单摘要只取顶层字符串字段，`queries` 是数组）。
  - 平台「模型」一节保存后，本插件配置页的状态行不会自动重算，重新进入页面才重算。
  - `validate.ts` 把已废弃的 IPv4 兼容 IPv6 写法（`::a.b.c.d`）判为公网单播，`web_fetch` 与搜索都受影响，尚待修复。
  - 内网搜索网关放行只覆盖 RFC 1918 / ULA；网关在 CGNAT（100.64/10）、链路本地或回环上仍不可用。放行后若私网 DNS 被篡改，搜索请求（含渠道密钥）可能发往内网其他主机，风险由「端点由用户填写」承担。
  - 配置页与就绪自报直接读模型文档，「只取一个槽、密钥不出 control」只靠插件自律与用例，没有平台机制约束。

## 开发

- **需要 Node ≥ 22.18。** HTML 转换在 worker 线程里运行，worker 按文件地址加载转换模块；用例跑的是源码，加载的是 `src/convert-core.ts`，依赖 Node 原生剥离类型（22.18 起缺省开启）。产物里加载的是 `dist/convert-core.js`，运行时没有这条要求（`src/convert.ts`）。
- 构建：`pnpm -F @topos/plugin-web build`（含配置页界面的两次 vite 构建）；测试：`pnpm -F @topos/plugin-web test`。
- 相关设计裁决：
  - `openspec/changes/topos-prompt-hygiene-and-web-access/`（工具设计，§三）
  - `openspec/changes/topos-web-config-ui/`（配置页、结果卡与内网网关放行）
  - `openspec/changes/topos-plugin-readiness-status/`（就绪自报）
