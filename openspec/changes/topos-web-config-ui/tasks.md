# 任务

## 0. UX 初稿与 spec（本 PR）

- [x] 0.1 读源码核实每项配置的真实语义与优先级（`config.ts` / `route.ts` / `system-proxy.ts` / `validate.ts` /
      `provider-deepseek.ts` / `runtime.ts`）与 `topos-prompt-hygiene-and-web-access` tasks §5 的裁决，写进 design §一
- [x] 0.2 核实可用的平台通用口子：settings surface（`topos-plugin-config-subpage`）、`declares.readiness`
      （`topos-plugin-readiness-status`）、封存描述符 + `absorbsToolCallId`（`@topos/plugin-work` 先例）；
      `transcript-card` 实时卡实例不进日志、不适用（design §1.2）
- [x] 0.3 HTML 初稿 `assets/web-config-v1.1.html` + `.js`，`assets/render-web-config.mjs` 渲染 19 张 PNG（亮 / 暗、窄窗口）
- [x] 0.4 design 内嵌全部图、spec 内嵌关键图并标「初稿待用户确认」
- [x] 0.5 独立评审（提 PR 前）。并入的发现：指路改为「打开『插件』页，在『内置插件』一组中……」（「插件」页签已删）；
      平台「模型」一节照实画出自带保存与生效提示、删掉插件重复的生效说明、写明一页两个保存（Q6）与状态行不随模型保存重算；
      端点说明按渠道分写法；fake-ip 开关对 IP 字面量的作用更正；搜索状态补「服务商不认识」「渠道无密钥」「端点无效分渠道」到十档；
      网络状态补「代理地址无效」到六档；代理口令脱敏；例外表无代理地址时拒收、示例换公网后缀；槽说明缩短、节标题改「搜索服务」；
      卡片补平台模型摘要栏并记下宿主文案过时；结果卡数据来源与失败类别写成 design §3.1；Q1 如实写明绕开 owner-bound 约定；
      补 05a 暗色与 05b 已确认整页；减少动态效果格标为目标形态、非本 change 验收
- [x] 0.6 **用户确认初稿**（2026-10-16，已经用户确认），裁决 design §六 Q1–Q6 已写入；按 Q2 重渲为 v1.1（差异见 design 文件头）

## 1. 配置页（全部在 `packages/topos-plugin-web`）

- [x] 1.1 状态判定纯函数：`src/search-status.ts` `searchStatusOf`（十档，建在 #273 的 `searchServiceOf` 上，只用
      `isDeepSeekChannel` 与「密钥是否为空」细分；`isDeepSeekChannel` 从 `provider-deepseek.ts` 抽出，端点推导自己也改用它）、
      `src/network-status.ts` `networkStatusOf`（六档，读 `webSettingsOf` 的结果）+ `maskProxyUrl`。用例
      `test/search-status.test.ts`（十档逐档 + 枚举穷举 + 「可用三档 ⇔ searchServiceOf ready」对拍）、
      `test/network-status.test.ts`；与宿主「未指定」的对拍在验收 `web-settings-surface-wire.test.ts`
- [x] 1.2 control `web.settings.read` / `.save` / `.reset-provider`（`src/settings-control.ts` + 纯函数 `src/settings-store.ts`；
      模型文档只经 `src/search-facts.ts` 取一个槽的非机密事实，裁决 Q1 的边界写在该文件头）。用例
      `test/settings-control.test.ts` 13 条：只写本命名空间、其余命名空间与 `search.provider` 不动、脱敏值未改保留原值、
      多项校验失败整页不落盘、清空即删键、答复无密钥无口令、参数类型错误、已中止不落盘、恢复默认搜索服务
- [x] 1.3 核对 `environment` 同源：桌面宿主 control 的 `context.environment`（`plugin-platform-context.ts`）与运行贡献的
      （`run-wiring.ts` / `run-driver.ts`）都是 `host.env`，同源；状态行「环境变量」档无需改写。命令行没有配置页
- [x] 1.4 surface：`src/surface/`（骨架照 `@topos/plugin-document-render`：`embedded.ts` / `standalone.tsx` / `appearance.ts` /
      `settings-port.ts`，界面 `ui/WebSettings.tsx` + `ui/sections.tsx` + `ui/StatusLine.tsx` + `ui/status-copy.ts`）。
      `@topos/app` 零改动。用例 `test/surface/ui/WebSettings.test.tsx` 8 条、`status-copy.test.ts` 3 条、`settings-port.test.ts` 1 条
- [x] 1.5 清单：`controls` 四个、`surfaces` 一个（`web-settings`）、`interceptors` 一个（`web-search-card`）；构建脚本加 vite surface
      构建；UI 依赖进 `devDependencies`（打成自包含 `embedded.js`，运行时依赖登记不变）；槽 `hint` 两处同步缩短
- [x] 1.6 Wire：`src/plugin.ts` 注册 control / surface / 拦截器；验收 `topos-plugin-acceptance/test/host/web-settings-surface-wire.test.ts`
      3 条（清单声明、读写往返无密钥、状态行与卡片对拍：未指定 / 渠道不支持 / 确认后可用两处同时变）
- [x] 1.7 变异检验（均已逐字节还原）：判档把「待确认」落成「渠道不支持」→ 3 红；保存跳过校验 → 1 红；读取把密钥放进档案名 → 2 红；
      代理口令不脱敏 → 5 红；脱敏值未改时不换回原值 → 1 红；界面确认框不看渠道 → 1 红；被拒当作已保存 → 1 红

## 2. 就绪自报（#273 已落地，本 change 改读十档枚举）

- [x] 2.1 `src/readiness.ts` 改读 `searchStatusOf`（与配置页同一段 `search-facts.ts` 解析）；`unbound` 与三档可用答就绪；
      新增「凭据缺失」「端点待确认」「其他渠道端点无效」三句；端点无效与服务商无法识别的下一步由「用户配置文件」改指卡片上的「配置」。
      `test/readiness.test.ts` 8 条
- [x] 2.2 `topos-plugin-readiness-status/tasks.md` 2.2 补指回本 change
- [x] 2.3 变异检验：未指定也报 → 1 红；判档改坏（见 1.7 第一条）同时红就绪自报 1 条

## 3. 搜索结果卡

- [x] 3.1 **前提不成立**：core `runOne` 先 `settle()` 执行工具，再跑 `TOOLS_POST_EXECUTE`，链尾 `next()` 只交回算好的结局。
      用例 `test/search-card.test.ts`「前提」一节用真实运行钉住（执行先于执行后链条；包在 `next()` 外的 `AsyncLocalStorage`
      在执行时取不到值）。换用执行前拦截点登记入参对象的方案，写进 design §3.1
- [x] 3.2 `WebError.reason`（`types.ts` `SEARCH_FAILURE_REASONS` 八类 + `failureReasonOf` 按码推）；服务商为 401/403、其他状态、
      非 JSON、无结果块各给类别；描述符纯函数 `searchCardDisplayOf`（成功 / 空 / 截断与正文预算 / 失败 / 取消；只列来源，裁决 Q4；
      只有 http(s) 地址做成链接）
- [x] 3.3 运行拦截器 `webSearchCardInterceptor`（order 100）：`TOOLS_PRE_EXECUTE` 登记 callId → 入参对象，工具收尾按入参对象写
      `search-capture.ts`，`TOOLS_POST_EXECUTE` 取回、写封存事件 + 发实时帧；取不到或写失败保留通用工具行
- [x] 3.4 用例 `test/search-card.test.ts` 11 条（真会话日志、真总线、真分派）：吸收键、`modelProjection: none`、实时帧、Q4 无摘要、
      逐字相同的两次调用不串、失败无错误码、无结果、被替代执行不发卡、外层改写输出后照常、回放；`test/search-capture.test.ts` 3 条；
      `test/provider-deepseek.test.ts` 失败类别 1 条
- [x] 3.5 变异检验（均已还原）：去掉 `absorbsToolCallId` → 2 红；失败分支落成功 → 2 红；描述符混入错误码 → 1 红；「回包无法识别」
      落成空 → 1 红；服务商不给「无法识别」类别 → 1 红；侧通道改按 `payload.call.input` 取（不经执行前登记）→ 6 红（core 交给执行的
      入参与调用记录上的不是同一个对象，证明登记不可省）

## 3b. 搜索经代理（裁决 Q2）

- [x] 3b.1 `src/routed-http.ts` `routedHttp`：复用 `route.ts` `routeFor` 与 `wireTarget`（从 `fetch.ts` 挪到 `route.ts`，两处共用），
      undici `request` 发出；服务商的出站口子由 `typeof fetch` 收窄为 `SearchHttp`（全局 `fetch` 结构上仍满足，用例替身不变）
- [x] 3b.2 用例 `test/routed-http.test.ts` 4 条（经代理且代理连校验过的 IP、Host 头保留 / 例外表直连钉 IP / 私网端点被拒不发请求 /
      非 2xx 交回状态），`test/runtime.test.ts` 1 条（缺省装配走 `routedHttp`：端点解析到内网即拒）
- [x] 3b.3 变异检验（均已还原）：搜索改回全局 `fetch` → 1 红；不用 `wireTarget`（经代理不钉 IP、不保留 Host）→ 1 红
      （首轮这条 0 红，按「把断言挪到有区分力的那一层」补了代理目标与 Host 头的断言后 1 红）

## 4. 对照验收

- [x] 4.1 实现截图（`assets/impl-web-config-v1.1-*.png`，标「实现验收」）：用插件自己的 `WebSettings` 组件 + 替身端口在无头 Chromium
      渲染，亮 / 暗、430 宽。对照 S-WEB-02 ～ 05、07 与 S-WEB-06 各档：- 一致：两节结构、状态行逐档文字与标记有无、端点说明按渠道换写法、确认框出现条件、校验失败行内 ✕ 与「本次未保存任何更改」、
      页尾旁注、窄窗口单列；- 偏差：截图只含插件 surface，页标题、面包屑与「模型」一节由平台二级页框架画（不在本插件）；确认框用 antd 复选框（初稿是示意方框）；
      保存成功后旁注换成「已保存。」（初稿未画该瞬态）；- **未截图**：S-WEB-01 卡片与 S-WEB-08 结果卡由平台 App 渲染（卡片行、封存描述符的通用渲染器），本 change 不改 App，
      行为由验收用例与 `search-card.test.ts` 的描述符结构钉住，未做真机截图；- 键盘：Tab 顺序即 DOM 顺序（端点 →（确认框）→ 代理 → 例外表 → 开关 → 保存 → 放弃更改），错误项 `aria-invalid` +
      `aria-describedby` 指向行内错误（用例断言）。
      **豁免**：S-WEB-08a「减少动态效果」一格是平台过程卡的目标形态；S-WEB-01「未指定模型」那句宿主文案由平台提供，本 change 不修改。

- 2026-10-16 T4 真机补验收（受阻）：独立工作树按交接要求完成过滤构建与 bundle 准备；`SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk pnpm --filter topos-desktop dev` 启动了桌面进程和 sidecar，但 `curl http://localhost:5173/` 退出 7，当前 UI 工具未列出该调试窗口。因此 S-WEB-01 卡片与 S-WEB-08 搜索结果卡仍无真机实现截图；未作与 v1.1 初稿的视觉结论。后续须在可操作窗口中补拍并对照。

## 5. 独立评审（提 PR 前）

- [x] 5.1 全新上下文评审 `origin/main...HEAD`，插件边界两个方向均干净。并入的发现：- 【安全】`maskProxyUrl` 原先靠 URL 解析 + 正则，无协议头（`user:pass@host`）、口令含 `@` 或 `/` 三种写法会露口令；
      改为按「协议头之后、最后一个 `@` 之前」整段遮掉，三种写法进用例。变异：退回「只认 URL 解析出的 username」→ 2 红 - fake-ip 段被拒原先归「端点地址被拒」、让用户去改本来正确的端点；`validate.ts` 抛出处带 `fake-ip` 类别，结果卡指向代理地址
      或 fake-ip 开关。变异：抛出处不带类别 → 1 红 - 读取 / 保存失败原先整句显示原始异常；改为固定三段式，原始信息只放括号里当原因 - 「凭据缺失」三处句子原先叫用户「填写密钥」，而无需认证的渠道界面上没有密钥输入框；改指「认证方式」改为「Bearer API Key」- 只改了代理主机或端口、口令处仍是 `***` 时接回原口令（原先会把 `***` 当用户名写盘）。变异：不接回 → 1 红 - 结果卡里来自回包的日期与非网页地址转义；超长地址退成不带链接的一行（原先第一条就超预算、列表为空）。变异：日期不转义 → 1 红 - 确认框「未指定不出现」补用例。变异：去掉未指定守卫 → 1 红（首轮评审指出原先杀不死）- `pnpm-lock.yaml` 恢复为 main 的格式，只剩本插件的新增条目 - 「恢复默认搜索服务」指路用「点击」

## 6. 内网搜索网关放行（用户裁决 2026-10-16，修复 Q2 回退）

- [x] 6.1 `src/search-gateway.ts`：`privateGatewayClassifier`（只把 RFC 1918 / ULA 的 blocked 改判）+ `searchRouteOptions`
      （只在用户填了搜索端点时换判定，其余选路选项原样）；`runtime.ts` 搜索出站改用它。`web_fetch` 不经过这里
- [x] 6.2 用例：`test/search-gateway.test.ts` 20 条（私网 6 种写法放行；回环 / 链路本地 / 元数据 / 未指定 / CGNAT / 文档段 /
      映射回环 / NAT64 包私网 / 组播 11 种仍拒；公网与 fake-ip 原样；没填端点不换判定；其余选项不另起一套）；
      `test/runtime.test.ts` 1 条（同一设置下：搜索对解析到 10.0.0.5 的填写端点放行并经代理 CONNECT 到该 IP，
      `web_fetch` 对同一主机照旧 `WEB_BLOCKED_URL`、代理未被连）
- [x] 6.3 配置页端点说明、结果卡「端点地址被拒」一句、README 同步；design §3.2 写明边界与图的差异
- [x] 6.4 变异检验（均已还原；只跑受影响的 6 个用例文件）：私网放行去掉 → 2 红；放行扩到回环与链路本地 → 5 红；
      放行不看是否填了端点 → 2 红；运行时搜索不用网关选项 → 1 红；放行外溢到 `web_fetch`（抓取也用网关选项）→ 1 红；
      映射写法不还原 → 1 红；对照：把 `web_fetch` 的基础判定 `classifyAddress` 也放开私网段 → 既有的抓取 / 地址判定用例红
      15 红（`validate.test.ts` 地址判定、`fetch.test.ts` 内网拒绝、本节运行时用例等），证明既有守卫仍在

- [x] 6.5 独立评审（专核放行范围）：`web_fetch` 各路径（直连、经代理、IP 字面量、重定向）无外溢；ipaddr 的 `private` /
      `uniqueLocal` 正好是 RFC 1918 与 fc00::/7。**发现并修正一处外溢**：探测到的 NAT64 自定前缀若在 ULA 段，DNS64 合成的
      `fd00:64::a9fe:a9fe`（内嵌 169.254.169.254）、`fd00:64::7f00:1` 会被放行；改为落在任一探测前缀里的地址一律不放宽。
      用例 +1（先红后绿）；变异：去掉该判断 → 1 红。文案收紧为列出三段私网与「本机或其他受保护的地址」。
      评审另指出的既有问题（不属本次）：基础判定把已废弃的 IPv4 兼容写法（如 `::7f00:1`）判为公网，抓取与搜索都受影响，
      记入已知口子另修

## 已知口子

- 执行期间 `web_search` 的通用工具行没有摘要（清单摘要规格只取顶层字符串字段，`queries` 是数组）
- 平台「模型」一节保存后，插件 surface 的状态行不自动重算（没有跨节通知口子），重新进入页面才重算
- 平台 `ProcessShell` 的运动与 `ux-design-principles` §3 有差距（收放同时长、减少动态效果下箭头不换字形），平台侧另立项
- 宿主「未指定模型」文案「请在本卡片中选择」已过时（模型选择在二级页），平台侧另修
- `control/rules/user-facing-copy.md` 里「插件」页下有同名「插件」页签的说法已过时（`AppPanes.tsx` 已删该页签），规则另修
- 既有问题（评审发现，非本 change 引入）：`validate.ts` 把已废弃的 IPv4 兼容 IPv6 写法（`::a.b.c.d`，如 `::7f00:1`）判为公网单播，
  `web_fetch` 与搜索都受影响，需另起修复
- 初稿未单独画「首次读取中」与「配置文件写入失败」两态，文字约定见 design §四（实现按约定）
- 内网搜索网关放行（2026-10-16 裁决）只覆盖用户填写的端点解析到 RFC 1918 / ULA；网关若在 CGNAT（100.64/10）、链路本地或
  回环上仍不可用，缺省 DeepSeek 端点不放行私网；放行后私网 DNS 被篡改可让搜索请求（含渠道密钥）发往内网其他主机，
  风险由「端点由用户填写」承担
- 裁决 Q1 的例外：配置页与就绪自报直接读模型文档，「只取一个槽、密钥不出 control」只靠插件自律与用例，没有平台机制约束
- 结果卡与配置页的面向用户文字没有机检（`control/rules/user-facing-copy.md`），只有「不出现键名 / 变量名 / 错误码」一条结构断言
