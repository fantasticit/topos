# 浏览器自动化：任务

状态图例：`[x]` 已完成，`[ ]` 未开始。所有界面任务须在对应 UX 初稿就绪之后开始；初稿与 spec 单独成提交。
文字已于 2026-12-03 全部获批（`design.md` §7.4），不再是界面任务的前置。

## 前置

- [x] 修复本 worktree 开发环境（主仓快进并装好依赖，钩子不再拦截；2026-12-03）。
- [x] 用户裁决 D1–D12（2026-12-03，记录在 `design.md` §10.2）。
- [x] 全仓搜索 `browser-operation` 的引用位置（结果在 `design.md` §8.1）。
- [x] 读 `packages/topos-core/src/security/` 的审批策略，补全档位表并确认「每次都问」没有工具声明侧的等价物（`design.md` §6.4、§1.3）。
- [x] 读旧插件 `probe.ts`、`settings.ts`、`settings-control.ts`（`design.md` §8.3）。
- [x] 核对 Claude SDK 0.3.333 的 `sdk.d.ts` 字段名（`design.md` §2.2）。
- [ ] 读 `packages/topos-plugin-mcp/src/preparation.ts`，确认工具执行中如何发起插件自带的输入请求（P3 接管卡的前置）。
- [ ] 读 `tools/verify-plugin-removal.mjs` 与清单迁移模块的声明写法（旧插件下线的前置）。

## P0 探针（只产出结论，不写产品代码）

- [ ] Codex 0.171.0：`thread/start` 的 `config` 里只在线程级给 `mcp_servers` 条目，工具是否可见、可调。
- [ ] Codex：对桥接工具的调用是否发征询；形状；如何只对本桥放行。
- [ ] Codex：`features.*` 与三个内置插件的关闭键是否仍有效；确认不下发 `node_repl` 的 `enabled`。
- [ ] Claude Code：进程内服务加 `allowedTools` 是否确实不再经 `canUseTool`；自带的浏览器扩展能力在 SDK 路径下是否默认关闭；用户自己登记的浏览器类外部工具服务会被加载（`settingSources` 缺省即全部加载，已核实），决定是否加 `disallowedTools`。
- [ ] playwright-core：以本机浏览器持久上下文启动，确认走管道不开端口、不抢焦点、可剔除自动化标志、退出后登录态仍在；macOS 与 Windows 各一次。
- [ ] playwright-core：快照编号接口可用性与版本下限（仓内测试依赖是 1.62.1，Cindy 的教训要求 ≥ 1.63.0）；插件 dist 体积增量。
- [ ] 结论写入 `research/spike-results.md`，逐项附可复跑脚本与原始输出。

## P1 最小闭环

- [ ] UX 初稿 S1、S2、S3（亮暗加窄窗），写入本 change 的 `assets/` 与 `design.md`；单独成提交。
- [ ] 新包骨架、清单（tools、controls、readiness、storage、surfaces、internalTerms）、发行清单与 `core-modules.json` 登记。
- [ ] `licenses/`：上游许可原文（版权行从上游该提交取）；移植文件头的来源与修改声明。
- [ ] 搬入 locate、detect、settings、settings-control 及其用例；probe 改造（它依赖 `chromium-pipe.ts`，见 `design.md` §8.3）。
- [ ] 内核：启动与关闭、标签页登记与会话归属、同会话串行队列。
- [ ] 快照与元素编号（绑定标签页与快照代次）。
- [ ] 动作：click、type、press、select、hover、scroll；read；wait。
- [ ] 工具 `security` 声明：`effect: 'external'`、不声明 `networkAccess`、origin 目标；只读档由插件自己拒绝交互类动作。
- [ ] 运行时强制：密码类字段拒填与打码；跳到未授权站点不回内容；非 http(s) 与元数据地址拒绝。
- [ ] 设置页：程序区加登录区。
- [ ] 行为用例加变异检验（每条记录改坏哪一处、红了几条、已还原）。
- [ ] 真实浏览器冒烟；真机截图（文件名带构建短 SHA）。
- [ ] 旧插件下线（独立 PR）：删包（含 `gallery/`）、发行清单 `:885`、`core-modules.json:949-950`、锁文件、删包终验、`topos-desktop-ux-v6` 下相关规格标注被替代、旧设置迁移、旧 profile 删除并提示重新登录。
- [ ] Wire 核对：从真实会话入口发一句话到浏览器动作再到结果上屏，全链路各一次。

## P2 会话引擎工具桥

- [ ] 平台契约 `session-tools.ts` 与 `PluginSessionInput.tools`；协议次版本。
- [ ] 宿主实现：物化、同一条分发与审批、归属复核、无人值守、日志记账形状。
- [ ] 平台侧用例（中性夹具）加变异。
- [ ] 引擎：`bound-session.ts:108-131` 把 `input.tools` 与 persona、context 一起带进轮次；`ProviderTurn.tools`。
- [ ] 引擎：Claude 进程内服务（`createSdkMcpServer`、`Options.mcpServers`）与 `allowedTools`；会话配置指纹含工具集。
- [ ] 引擎：Codex 本机端点、每会话路由段、未登记 401；`config` 合并；征询分支。
- [ ] 引擎：无条件关闭自带浏览器与电脑操作。
- [ ] 引擎：桥接工具的呈现改用端口给的标题。
- [ ] 录制回放用例；两款真实程序各一轮冒烟；确认一步只出一张卡。
- [ ] 若线程级注入不通：清单与发行清单的进程参数策略变更，单独评审。

## P3 接管与敏感动作

- [ ] UX 初稿 S4、S5、S6。
- [ ] 平台：工具安全声明增加「只认当场单次放行」标记，接到既有 `userOnce`（中性夹具测；变异）。
- [ ] handoff。
- [ ] screenshot（图片附件，模型可见）、clickCoords。
- [ ] batch（上限、不嵌套、不含逐次审批动作、失败即停）。
- [ ] upload（限工作区、逐次审批）。
- [ ] 敏感表单判定（含密码或支付字段）与逐次审批；完全放行档下支付类表单仍询问。
- [ ] 已授权站点列表、撤销；清除浏览数据。
- [ ] 用例、变异、冒烟、真机截图。

## P4 加固

- [ ] download、dialog。
- [ ] 跨域子框架内的快照与动作。
- [ ] macOS 外部链接归还。
- [ ] Windows 全流程真机验证。
- [ ] 空闲回收与应用退出排空的用例。
- [ ] 候选浏览器扩到 Edge、Brave（需有依据的安装位置）。
- [ ] 快照 diff 的 token 对比，决定做不做。

## 已知口子

- 两款引擎未在开发版跑通真实一轮；P2 的引擎侧结论在跑通前只是代码推断。
- Claude Code 用户自己配置的预授权规则会让工具不经宿主卡执行（`packages/topos-plugin-local-engines/src/providers/claude-permission.ts:19-20`）；桥接工具走平台闸门不受此影响，但引擎自带工具仍受影响。
- Claude Code 会加载用户自己登记的外部工具服务（`settingSources` 缺省全部加载）；其中若有别的浏览器类服务，模型面前会有两套，P0 定处理办法。
- 提示词注入：已授权站点内的恶意页面内容可以诱导模型做站内操作；只有敏感表单逐次审批与不可信内容提示两层，不是边界。
- 敏感表单判定是启发式，有漏判与误判。
- P3 之前，完全放行与自主审批模式下所有浏览器动作静默（含将来的上传），因为「只认当场单次放行」标记要到 P3 才有；P1、P2 不提供上传与下载。
- macOS 外部链接可能落进梅莉使用的浏览器实例，P4 前不处理。
- 只认 Chrome 与 Chromium 的标准安装位置，其余浏览器需手填路径。
- 命令行组合根不装引擎插件，也不提供会话工具访问端口；浏览器插件是否进命令行发行档未定。
- 旧插件直接用 `child_process` 起浏览器、发行清单里未声明进程原生能力（旧 `chromium-pipe.ts:35`，发行清单 `:885-888`）；新插件由 Playwright 起进程，同样不经平台进程监督。是否应纳入进程授权未核实，需单独裁决。
- 设计稿里的体积与工作量为估算。
