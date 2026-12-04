# 第三期实施方案：接管、敏感动作逐次审批、已授权的网站、清除浏览数据

写于 2026-12-03，行号以分支 `feat/browser-p3-design` 的 `ec1024c53` 为准。只读代码得出，没有运行任何实现、测试或构建。
凡标「未核实」的条目是没有读到源码或没有实测的事实，落地时先核实再动手；没有标的行号与函数名都是读过原文的。

路径约定：不带前缀的路径相对仓库根；`插件/` 指 `packages/topos-plugin-browser-automation/`；`core/` 指 `packages/topos-core/src/`；`host/` 指 `packages/topos-host/src/`；`app/` 指 `packages/topos-app/src/`。

---

## 0. 结论

### 0.1 一句话方案

平台加五个中性的小原语，插件加四项能力。

- 工具安全声明多两个按入参判定的方法：一个把这次调用标成「只认当场单次放行」，一个给出「这次要做什么」的一句话。前者接到既有的 `ApprovalSubject.userOnce`，不新造概念。
- 工具结果可以自报「已取消」。
- 宿主的提问应答通道认撤回信号。
- 会话工具访问端口接上真实的提问通道。
- 插件 control 上下文多一个只看得见自己工具的审批规则端口。

### 0.2 与 `design.md` §13 的出入（读代码后发现）

| 设计稿原文                                                 | 读到的事实                                                                                                                                                                                                                                                      | 本方案                                                                                     |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| §13.2 第 5 条列了甲、乙、丙三个通道选项                    | 有第四条现成的路：工具扩展上下文带本次装配的配置，配置里有提问通道（`core/composition/tools.ts:84-90`、`:265`）。技能安装工具与外观工具都这样取（`packages/topos-plugin-skill/src/runtime.ts:157-164`、`packages/topos-plugin-app-theme/src/runtime.ts:62-70`） | 走这条路，记作选项丁。主模型会话零平台改动即可出卡                                         |
| §13 S4「取消是『已取消』」（历史卡）                       | 提问类历史卡的卡头只有「已回答」与「提问记录」两种（`app/features/conversation/ui/requests/RequestCard.tsx:148-180` 的 `headTitle`，`:176`）；「已取消」是卡体里的结局标签（`:313-326` 的 `outcomeLabel`）                                                      | 用户取消后卡头是「提问记录」、卡体是「已取消」。属平台现状，不改；`design.md` 的措辞要更正 |
| §13.2 第 10 条「未核实工具能否报成已取消」                 | 不能。结局只在「结果失败且本次调用的信号已中止」时记取消（`core/loop/pipeline.ts:497-499`），其余按 `ok` 记成功或失败（`:140-142`）                                                                                                                             | 加中性字段，见 §2.4                                                                        |
| §5「空闲 10 分钟回收」                                     | 插件里没有实现：`插件/src` 下没有任何空闲计时；`tasks.md` 把它列在 P4                                                                                                                                                                                           | 接管等待期间今天不存在被回收的问题；P4 做回收时要把在途接管算作活动，记进 `tasks.md`       |
| §13 S4「打开浏览器（把这个浏览器窗口带到前台）」复用已批 8 | 现有的 `show()` 是新开一个标签页并带到前台（`插件/src/kernel/playwright-driver.ts:171-174`），不是把要登录的那个标签页带到前台                                                                                                                                  | 内核加「把指定标签页带到前台」，见 §3.4；做法未核实                                        |
| §13.2 第 8 条选项甲「列出针对自己工具的允许规则」          | 规则不带工具归属（`core/protocol/security.ts:19-30`）；站点类允许规则按目标匹配，不分工具（`core/security/approval-policy.ts:210-229` 的 `matchesRule`）                                                                                                        | 规则加可选的来源字段，按来源归属，见 §4.2；由此带来一处列表不全，记在 §9 风险 1            |

### 0.3 切片

- 平台片：PA1 单次放行与操作说明、PA2 审批面板、PA3 自报取消与提问撤回、PA4 会话工具访问的提问通道、PA5 工具审批规则端口。
- 插件片：PB1 敏感提交判定、PB2 上传、PB3 接管动作、PB4 接管卡界面、PB5 已授权的网站、PB6 清除浏览数据。
- 收尾：PC1。

PB6 不依赖任何平台片，可最先做。PA1、PA3、PA5、PB6 互不依赖，可并行。详见 §6。

---

## 1. S5 敏感动作逐次审批

### 1.1 平台原语：工具声明侧的单次放行

`core/tools/types.ts` 的 `ToolSecurityDeclaration`（`:318-351`）加两个可选方法，写法照 `effectOf`（`:330`）：

```ts
/**
 * 按入参判定这一次调用是否只认人工当场的单次放行；返回真即本次审批主体置 `userOnce`。
 * 给「同一件工具里个别动作不可逆、不该被任何长期授权代放行」的形态用。不得抛错。
 * 置位的调用，其细化后的副作用不得是 `read`。
 */
userOnceOf?(input: unknown): boolean | undefined;
/**
 * 这一次调用要做什么的一句话，原样上审批卡与审计；平台不解释内容。
 * 单行、有长度上限（建议 120 字符，超出截断，换行折成空格）。不得抛错。
 */
actionOf?(input: unknown): string | undefined;
```

接线只有一处：`core/loop/pipeline.ts` 的 `authorize`（`:314-349`）。它今天在 `:327` 读 `effectOf`，在 `:328-348` 构造审批主体。照同一写法读两个新方法，带进 `gate.authorize` 的入参。

**一个概念，两个置位处。** `ApprovalSubject.userOnce`（`core/security/types.ts:202-207`）仍是策略层唯一的判据。置位处从一处变两处：会话权限请求恒置位（`host/plugin-session-permission.ts:167`），工具声明按入参置位。策略、候选、审计都不动。

读到的现有裁决，对工具路径原样成立：

| 情形                                 | 结果                     | 依据                                                                                                                                                                             |
| ------------------------------------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 强制保护、拒绝规则                   | 拒绝，排在单次放行之前   | `core/security/approval-policy.ts:315-335`                                                                                                                                       |
| 沙箱只读                             | 直接拒绝，来源记模式策略 | `userOnceDecision` `:370-380`；文字是平台现有的那一句（`core/security/approval-verdict.ts:181-184`）                                                                             |
| 无人值守                             | 拒绝，无通道             | 同上。管线里的预批准叠加不会改写它：策略路径的结局带 `decisionSource`（`approval-verdict.ts:160-163`），`applyPreapproval` 见到即原样返回（`core/security/approval.ts:314-316`） |
| 标准、严格、自主、完全访问，有人值守 | 一律询问                 | `:336-337` 排在允许规则（`:339`）、任务预批准（`:353`）、模式裁决（`:361`）之前                                                                                                  |
| 候选                                 | 只有「允许一次」         | `core/security/approval-policy-gate.ts:421-424`                                                                                                                                  |
| 已有本任务或工作区的站点允许规则     | 仍询问                   | 同上，允许规则不代放行                                                                                                                                                           |

**读代码发现的一个坑，PA1 必须钉住。** 单次放行置位、细化后的副作用是 `read`、且没有边界越界时：

1. `effectiveViolationOf` 对只读直接返回空（`approval-policy-gate.ts:94-96`）。
2. `finishAuthorization` 见到空的有效越界就按「未穿越边界」放行，不出卡（`core/security/approval-authorization.ts:433-444`）。

会话权限请求没有这个问题，它的守卫恒给越界（`plugin-session-permission.ts:143`）。工具路径要封口：`authorize` 里若 `userOnceOf` 为真而副作用是 `read` 或未声明，按审批失败处理、调用不执行（落到 `pipeline.ts:430-441` 那条「审批策略读取或目标校验失败」的拒绝，fail-closed）。浏览器工具的敏感动作都是 `external`，不会走到；这条是为原语本身立的规矩。

### 1.2 「本次操作：{说明}」怎么走

说明文字由工具给，平台只定字段与呈现。

| 环节     | 改动                                                                                                                                    | 位置                                                                       |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 工具声明 | `actionOf`                                                                                                                              | `core/tools/types.ts`                                                      |
| 审批主体 | `ApprovalSubject.action?: string`                                                                                                       | `core/security/types.ts`                                                   |
| 请求     | `PermissionRequest` 加 `action?: string`、`userOnce?: true`、`toolTitle?: string`；在 `requestOf` 里从主体带出                          | `core/protocol/requests.ts:277` 起；`approval-authorization.ts:231-256`    |
| 线上协议 | 次版本 11 → 12，注释照 `:55-57` 第 9 条的写法补一条；老端忽略新字段                                                                     | `core/protocol/version.ts:65`                                              |
| 宿主出帧 | 白名单里加三个字段，否则到不了界面                                                                                                      | `host/permission-frame.ts:3-20`                                            |
| 引擎会话 | 不用改。会话工具访问走同一个分发函数与同一个应答通道                                                                                    | `host/plugin-session-tools.ts:205-210`                                     |
| 审计     | 中央审计事件加可选 `action`，`requested` 一步写入；会话日志的摘要事件不加（完整入参本来只进中央审计，`core/session/types.ts:315` 注释） | `core/security/approval-audit.ts:58-97`；`core/protocol/security.ts:70-96` |

审计字段有一张字段名表（`core/security/security-audit.ts:97` 附近），作用未读。PA1 动手前先看它是否决定导出与检索；若是，`action` 进表。

三个新字段各自的理由：

- `userOnce`：界面要知道「这是一张单次放行的卡」才能显示文字 29。从候选个数反推是第二处判据，不可取。
- `toolTitle`：见 §1.3 第 4 项。
- `action`：`design.md` §13.2 第 2 条选项甲。

### 1.3 面板改动（对所有工具生效）

`app/features/conversation/ui/requests/ComposerPermissionAnswer.tsx` 与 `app/features/conversation/model/requests/approval-presentation.ts`：

| 项  | 改动                                                                          | 影响面                                                   |
| --- | ----------------------------------------------------------------------------- | -------------------------------------------------------- |
| 1   | 请求带 `action` 时，在目标那一行之后加一行「本次操作：{action}」（文字 25）   | 只有声明了 `actionOf` 的工具，今天为零                   |
| 2   | 候选不超过一个时不渲染「更改范围」那个展开（`data-scope-options`）            | 今天只有会话权限请求（引擎越界申请），卡上少一处无用展开 |
| 3   | 没有拒绝候选时不渲染「拒绝仅对本次调用生效…」那一句（`data-denial-behavior`） | 同上                                                     |
| 4   | 请求带 `userOnce` 时显示文字 29                                               | 同上，引擎越界申请卡上也会出现这一句；对它同样为真       |
| 5   | 卡头标题 `approvalTitle`：没有类别时取 `toolTitle ?? toolName`                | 所有声明了展示标题的工具                                 |

第 5 项的 `toolTitle` 取自工具的 `uiPresentation.title`（`core/tools/types.ts:299`），管线构造主体时带上。两点未核实：

- 内置工具有没有展示标题。有的话它们的卡头也会从工具名变成标题，PA2 要逐件看一眼并在真机截图里对照。
- 「权限审批 · browser_automation」是否真在屏上出现（`design.md` §13.2 第 4 条本就标了未在真机核实）。

命令行端也渲染权限请求（`packages/topos-cli/src/view/requests.ts:122`、`src/render/prompt.tsx`）。本方案在 PA2 里只让它把 `action` 一行打出来；另外四项不做，命令行不装浏览器插件，记进已知口子。

### 1.4 插件侧怎么判「敏感」

**判据（D5：只对含密码或支付字段的表单）。** 一次 `act` 是敏感提交，当且仅当目标元素能提交一张含密码字段或银行卡字段的表单：

- `click`：目标是按钮类元素（`button`、提交或图片类型的 `input`、带按钮角色的元素、链接），且它所属的表单里至少有一个字段被判为密码或银行卡。
- `press`：键是回车，目标在这样的表单里（隐式提交）。
- 无表单的页面（单页应用常见）：目标不在任何 `form` 里，而同一份文档里存在不在任何 `form` 里的密码或银行卡字段时，按钮类元素的 `click` 一律算敏感。
- `type`、`select`、`hover`、`scroll` 不算：它们不提交。

字段级判据只用第一期那一个函数 `classifySensitiveField`（`插件/src/kernel/sensitive.ts:22-45`），取 `password` 与 `card` 两类；`otp` 不触发（D5 没有它）。不另写第二份启发式。

**在哪一层判。**

- 判定逻辑在内核的 `kernel/sensitive.ts`。
- 页面事实由驱动层收集：`DriverLocator` 加一个取「提交事实」的方法，在页面里执行，照 `collectFacts` 的写法（`插件/src/kernel/playwright-driver.ts:57-71`）。返回所属表单内各字段的 `FieldFacts`，以及「是否在表单内」「文档里有无表单外的敏感字段」。驱动层只做薄适配。

**时机是难点：安全声明的方法是同步的，问浏览器是异步的。** 第一期对审批目标已经遇到同一个问题，解法是工具层缓存（`插件/src/authority/session-sites.ts` 文件头最后一段）。这里照做，分两层：

1. **快照时预判，同步查表。** `capture`（`插件/src/kernel/operations.ts:131-158`）今天已经逐个带值字段取事实做打码。加一步：对本份快照里的按钮类编号与输入框编号取提交事实，得出「编号 → 密码或银行卡」的表，随快照结果交给工具层。工具层按会话、标签页、快照代次缓存，`userOnceOf` 与 `actionOf` 同步查表。

   为了不让每次快照多出上百次页面往返，先用一次页面级探测问「这份文档里有没有敏感字段」。没有就整步跳过。这条优化的收益未实测，PB1 先量。

2. **执行时复核，不一致就拒。** 快照到点击之间页面可能变（脚本后加了密码框、自动填充）。`actOnTab` 在 `refuseSensitiveInput` 之后、`perform` 之前（`operations.ts:245-249`）现取一次提交事实：现判为敏感而这次调用没有按敏感放行的，以新错误码拒绝执行，要求模型重新快照后再发起。重新快照会更新缓存，下一次调用就会出卡。

   「这次调用按敏感放行过」由工具层在 `ActOptions` 里带给内核，取值来自与 `userOnceOf` 同一次查表，不另判一次。

**误判方向：宁可多问。**

- 判不出来（取事实超时、元素不在）按敏感处理，与 `capture` 里打码的处理一致（`operations.ts:150-153` 的注释）。
- 不看字段是否为空：空密码框的登录表单点提交也会问。
- 无表单页面上按钮类点击一律问。

**漏判（记进已知口子）。**

- 跨域内嵌框架里的支付字段（多数支付服务商的卡号框）看不见，因为别站框架整体不进快照（`tasks.md` 已知口子第 114 行）。
- 用自定义元素加脚本提交、且字段不带任何可识别字样的表单。
- 点击表单外的一个普通元素触发脚本提交。

**与第一期「密码框拒填」的关系。** 两件事，判据同源，互不替代。

- 拒填（`operations.ts:177-196`）：模型不能往密码、验证码、银行卡字段里写字。不变。
- 敏感提交：字段里已经有值（用户接管时填的，或浏览器自动填充的），模型要点提交时每次都问。

拒填那条失败说明的下一步，从「请用户本人填写」改为「调用接管动作」。这是写给模型的英文说明（`插件/src/tool/result.ts`），不是产品文字；已批文字 14 不变。

**说明文字。** `actionOf` 返回已批文字 26、27。上传返回 28，文件名取入参路径的末段，截到上限。

### 1.5 上传

`upload` 动作，入参 `{ tabId, ref, path }`。

- `userOnceOf` 恒为真；`actionOf` 给文字 28。
- 只许工作区内的文件：路径经工具上下文的解析器落到工作区内才放行（`ToolContext.resolver`，`core/tools/types.ts:229`），越界按现有的 `path-outside-workspace` 失败。不自己拼路径（`control/rules/plugin-boundary.md` 第二节第 4 条）。
- 驱动层加 `setFiles`。Playwright 对「不是文件输入框而是点了才弹选择器」的页面怎么处理，未核实；PB2 先限定目标必须是文件输入框，否则如实报不支持。
- 只读沙箱：闸门直接拒（§1.1 表）。

---

## 2. S4 接管卡：通道

### 2.1 四个选项的评估

| 选项                                      | 读到的事实                                                                                                                                                                                                                                        | 评价                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 甲：插件加运行贡献，拿提问通道给工具用    | 运行附件上下文有 `input`（`packages/topos-plugin-node-api/src/run-contribution.ts:76-88`）                                                                                                                                                        | 可行但绕：要新增一个运行贡献，再在插件里把附件的通道递给工具扩展 |
| 乙：平台给 `ToolContext` 加提问通道       | `ToolContext` 今天没有（`core/tools/types.ts:219-287`）                                                                                                                                                                                           | 不需要：丁已经存在                                               |
| 丙：不出卡，接管只作为工具结果交回模型    | —                                                                                                                                                                                                                                                 | 已被裁决排除（S4 卡要做）                                        |
| **丁：工具扩展从装配配置取 `config.ask`** | `ToolExtensionContext.config` 是 `ToolSuiteConfig`（`core/composition/tools.ts:84-90`），其 `ask` 是提问应答通道（`:265`）。主运行里宿主把同一个通道同时给了装配配置与运行附件（`host/run-driver.ts:492`、`:571`、`:583`）。两个在用的先例见 §0.2 | **推荐**。零平台改动；与第一期「工具不靠运行贡献」的形态一致     |

用丁之后，平台只需要补两处缺口（§2.2、§2.3）和一个可选字段（§2.4）。

### 2.2 超时与撤卡：宿主提问通道认撤回信号

事实：

- 请求本身不带时限。`InputResponder` 的第二个参数只有一个信号（`core/security/types.ts:410-419`）。
- 主运行的应答通道完全不看这个信号（`host/run-driver.ts:180-186` 的 `askResponderOf`）：发帧、置等输入、停槽，然后一直等。
- 后果：发起方自己超时之后，卡还摆着，直到这一轮结束时整体清槽。内置提问工具两分钟超时（`core/security/ask.ts:38`、`:220-224`）今天就是这样。

改动（中性，一处）：`askResponderOf` 监听 `context.signal`，中止时把这一槽按取消兑现，与权限应答通道的收卡同一写法（`host/permission-responder.ts:31-40`）。已经答过的槽不在了，兑现是空操作。

**时限由发起方定，不写进平台。** 接管动作自己做 `AbortSignal.any([context.signal, AbortSignal.timeout(时限)])` 交给通道。平台里没有任何接管时限的数值。

时限建议 **8 分钟**，是插件里的一个常量：

- 长于内置提问的两分钟，够登录加两步验证。
- 短于 Codex 桥的工具调用超时 600 秒（`tasks.md` 第 155 行）。否则 Codex 先掐连接，桥中止调用，结局变成「已取消」而不是「超时」。

具体数值须用户定，见 §10。

### 2.3 引擎会话：会话工具访问接上提问通道

事实：`host/plugin-session-tools.ts` 里提问恒回不可用，共四处（常量 `:84`，使用处 `:192`、`:213`、`:224`）。

改动：这一份装配改用认领绑定的应答通道。它要做的事会话控制端口的 `ask` 已经全做了（`host/plugin-session-control.ts:424-437`）：停槽、发帧、置等输入、把槽记进 `claim.asks`。在此基础上加三件：

1. 挂到 `claim.permissionTail` 上排队，与审批卡、越界申请一张一张出（照 `plugin-session-tools.ts:148-159` 的 `queued`）。
2. 认 `context.signal` 撤回（同 §2.2）。
3. 认领已收回或插件换代时回不可用。

其余现有行为：

- 用户停止：现有的收场已覆盖。`claim.asks` 里的槽在停止与收回认领时按类型兑现（`host/plugin-session-permission.ts:33-35` 的字段注释）。
- 无人值守：不变，整个端口不提供工具（`plugin-session-tools.ts:287-290`、`:308-310`）。
- 对认领者仍不可见的东西不变：内置提问工具没有归属，过不了 `offeredOnly`（`:136-145`）。

`:224` 那一处是给运行附件的通道，是否一并换成真实通道未定。主运行里三处是同一个，照搬最一致；但本期没有需要它的附件。PA4 先只换 `:192`、`:213` 两处，`:224` 保持不可用并在注释里写明。

### 2.4 工具自报「已取消」

事实见 §0.2 第 3 行。用户点接管卡的「取消」时，工具只能返回失败，工具行显示「失败」。

改动：`ToolResult`（`core/tools/types.ts:153-185`）加可选字段

```ts
/**
 * 这次调用因用户当场取消而没有完成。只在 `ok === false` 时有意义：结局记 `cancelled`，
 * 不计失败预算，正文照常交还模型。
 */
readonly cancelled?: true | undefined;
```

`pipeline.ts:497-500` 的判定改为「结果失败，且（信号已中止，或结果自报取消）」。

先例：用户在审批卡上点「取消审批」今天就产生 `cancelled` 结局，而这一轮继续（`pipeline.ts:442-446`）。所以「取消而不终止运行」是既有语义，循环不需要改。会话工具访问端口的结局取值里已有 `cancelled`（`packages/topos-plugin-node-api/src/session-tools.ts:42-47`），原样透传。

代价：取消的结局不做失败分类（`pipeline.ts:642-643`），不进失败预算。模型在用户取消后可以反复发起接管，没有平台刹车。技能安装工具正是因此故意把「用户没同意」记成计预算的失败（`packages/topos-plugin-skill/src/install-tool.ts:203-209`）。本方案在插件里刹车：同一会话同一标签页，用户取消之后的下一次接管请求直接失败，不出卡，直到该标签页有过一次别的成功调用。这条是行为，不新增文字。

不做这个字段的替代：用户取消的工具行显示「失败」加文字 22，与初稿不同，要在 `design.md` §13 追记偏离。

---

## 3. S4 接管卡：动作、卡、恢复

### 3.1 何时触发：模型显式调用

推荐只做显式动作 `handoff`，入参 `{ tabId, reason }`（`reason` 上限 200 字符）。不做工具自动判定。理由：

1. 卡上有一行「梅莉给出的原因」是模型原文（§13 S4 结构），自动触发时没有这句话。
2. 自动判定「这是登录页」是又一套启发式，误判就是凭空弹卡打断用户。
3. 自动触发要把一次 `act` 调用从毫秒级变成可能挂 8 分钟，模型没有要求这件事。

模型怎么知道该调：工具描述里那条规则（`插件/src/tool/browser-tool.ts:42`）与拒填失败的英文说明都改成指向这个动作。

安全声明：目标是该标签页的站点（与其他动作相同，未授权站点先出站点审批卡）；不置单次放行；只读沙箱下允许（动手的是用户）。

### 3.2 执行流程

1. 取标签页站点。拿不到提问通道（`config.ask` 缺席）即「无法显示」。
2. 组请求：
   - `prompt`：降级正文，由已批 16、20、21 与模型原因拼成，供界面未加载时与历史卡使用。
   - `configuration`：指向本插件的输入请求界面，`payload` 带站点、原因、会话与标签页标识。
   - `choices`：两项，标签是已批 17、18；`allowCustom: false`。
3. **在会话的站点队列之外等待。** 不包在 `sites.withGrant` 里（`session-sites.ts:45-57`）；也不占内核的会话串行队列，提问发生在工具层。
4. 结局：

| 应答                                               | 工具结果                                                                                | 工具行         |
| -------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------- |
| 答了「已完成」                                     | 在 `withGrant` 里重新取一份快照并返回，正文前加一句英文回执（用户称已完成，请核对页面） | 成功，不摆标记 |
| 答了「取消」，或通道回取消且不是超时、不是运行中止 | 失败，自报取消（§2.4），正文带文字 22                                                   | 已取消         |
| 自己的时限到了                                     | 失败，正文带文字 23                                                                     | 失败           |
| 通道回不可用（无人值守、PA4 之前的引擎会话）       | 失败，正文带文字 24                                                                     | 失败           |
| 运行被停止                                         | 管线自己记取消（`pipeline.ts:497-499`）                                                 | 已取消         |

5. 「已完成」只是用户的说法。快照后若页面去了别的站点，按现有规则不返回内容并告知（已批 15），模型再发起一次调用时走站点审批；若仍在登录页，模型可再次发起接管。

工具行下的原因取的是工具结果的整段正文（`pipeline.ts:683-691`），而本插件的正文约定是「英文错误码与说明在前，已批中文句在后」（`插件/src/tool/result.ts:1-6`）。所以工具行下显示的不会只是文字 22、23、24 那一句。这是第一期就有的呈现（文字 14、15 同样），真机上长什么样未核实。若与初稿差得多，要么调整这三种结果的正文顺序，要么在 `design.md` 追记。PB3 的真机截图先看这一点。

### 3.3 卡用什么画

推荐：现有 `input` 请求类型，加插件自己的输入请求界面。不新增请求类型。

读到的事实：

- 路由：请求带 `configuration` 时，应用按插件标识与界面标识找到声明在输入请求槽的界面并渲染；找不到就退回内置呈现（`app/app/composition/PluginInputRequestSurfaces.tsx:28-56`；`app/features/conversation/ui/requests/ComposerAnswer.tsx:92-108`）。
- 作答：界面经 `input-request.current` 取请求、`input-request.answer` 作答（`packages/topos-plugin-contract/src/surface-bridge.ts:36-37`、`:139-144`；`app/app/routing/plugin-surface-input-request.ts:16-28`）。
- **能否调本插件的 control：能。** 应用侧对 `control.call` 没有按槽位限制，任何界面都落到同一条 `plugin.call`，带的是该界面所属插件的标识（`app/app/routing/plugin-surface-request.ts:148-158`）。先例是 MCP 的同槽界面，它在输入请求界面里用 `client.callControl` 调自己的 control（`packages/topos-plugin-mcp/src/surface/setup-standalone.tsx:79`；`surface/data/mcp-port.ts:17-28`）。宿主侧对界面会话令牌的校验没有读，标未核实；有先例在跑，风险低。
- 清单约束：输入请求槽只许 `inline` 布局（`packages/topos-plugin-contract/src/surface-declaration.ts:96-98`）。

实现形态照 MCP：独立页面入口（`packages/topos-plugin-mcp/package.json:57-65` 的第二个界面；构建配置 `packages/topos-plugin-mcp/vite.surface.config.ts`，其第 22 行起的多入口部分没有细读）。本插件今天只有内嵌入口（`插件/vite.surface.config.ts`），PB4 要加一个独立页面入口。输入请求槽能否声明内嵌执行未核实（契约注释只说「同信任整页界面可声明 embedded」，`packages/topos-plugin-contract/src/types.ts:158`），按不能准备。

卡内三个按钮：

| 按钮                   | 动作                                               |
| ---------------------- | -------------------------------------------------- |
| 「已完成，继续」（17） | `input-request.answer`，带 `done` 选项             |
| 「打开浏览器」（8）    | `callControl` 调新 control（§3.4），不作答，卡留着 |
| 「取消」（18）         | `input-request.answer`，取消                       |

未核实、要在真机上看的三点：

- 卡出现时焦点能否落到页面里的主按钮。
- Esc 在页面内由界面自己监听并作答取消，在页面外是否还有平台的 Esc 处理与之重复。
- 界面加载失败时的降级：会是内置选择题，要先选再点「提交回答」，按钮文字与初稿不同。属平台现有降级，接受。

### 3.4 「打开浏览器」：把指定标签页带到前台

内核加 `reveal(sessionId, tabId)`，驱动页面加对应方法；新 control `browser-automation.handoff.reveal`，参数取自卡的 `payload`。归属校验沿用标签页登记（标签页必须属于该会话）。

**做法未核实，PB3 第一件事是探针。** 第一期的标签页是在静默启动、没有窗口的浏览器里用后台开页开出来的（`playwright-driver.ts:163-169`；`launch-args.ts:33-35`）。把这样一个标签页交给用户，是激活目标即可，还是要先有窗口，在 macOS 上是否抢到前台，都没有测过。探针沿用 `research/spike-playwright/` 的写法，结论写回 `research/spike-playwright.md`。

失败时：control 答失败，卡上没有专门的失败文字（已批清单里没有）。按钮恢复可点，不新增文字，记进已知口子。

### 3.5 等待期间的浏览器

- 空闲回收：今天没有（§0.2）。
- 用户自己关了浏览器或标签页：「已完成」之后的快照按现有错误码失败（标签页不存在）。
- 浏览器程序路径在等待期间被改：下一次取内核时旧浏览器被关（`插件/src/kernel-registry.ts:31-48`），同上。
- 清除浏览数据在等待期间执行：同上。

---

## 4. S6 已授权的网站

### 4.1 平台中性接口

新文件 `packages/topos-plugin-node-api/src/tool-approvals.ts`，由 `src/index.ts` 转出；挂在 `PluginControlContext`（`index.ts:534-572`）上，可选：

```ts
/** 一条由本插件工具的审批卡产生的审批规则。 */
export interface PluginToolApprovalRule {
  /** 不透明句柄，只用于 `revoke`。 */
  readonly id: string;
  readonly effect: 'allow' | 'deny';
  readonly scope: 'user' | 'workspace' | 'session';
  /** 规则的匹配目标，原样。 */
  readonly matcher: ApprovalMatcher;
  /** 产生它的那件工具。 */
  readonly toolName: string;
  readonly createdAt: string;
  /** 用户级规则没有。 */
  readonly workspace?: { readonly id: string; readonly name: string } | undefined;
  /** 只有任务范围的规则有。 */
  readonly session?: { readonly id: string; readonly title: string } | undefined;
}

export interface PluginToolApprovalAccess {
  /** 当前用户名下，来源是本插件清单所声明工具的全部规则；含各工作区与未归档任务。 */
  list(): Promise<readonly PluginToolApprovalRule[]>;
  /** 撤销其中一条；不是本插件工具产生的、或已不存在的，答 false。 */
  revoke(id: string): Promise<boolean>;
}
```

- 装配处：`host/plugin-platform-context.ts` 的 `createPluginPlatformContext`（`:34-78`）。它已经拿得到调用方的所有者标识（第三个参数 `owner`，`:37`；先例 `createPluginAgentAccess(host, owner)`，`:71`）。
- 清单声明：`declares.toolApprovalAccess`（取值只有真或缺省），协议下限 **1.17**（现值最高 1.16，`packages/topos-plugin-contract/src/session-declarations.ts:15-18`）。写法照同文件的会话工具访问。没声明的插件拿不到这个端口。
- 线上协议不动：这是插件进程内的端口，不是帧。

### 4.2 归属判定：规则加来源

规则今天没有任何工具信息（`core/protocol/security.ts:19-30`）。

- **工作区规则与用户级规则**：`ApprovalRule` 加可选 `origin?: { readonly toolName: string }`。在用户从卡上选了长期候选、宿主建规则时盖上（`host/host-approval-policy.ts:85-111` 的 `prepareSelection`，工具名取自审批上下文 `context.toolName`）。存储层的解析（`core/security/approval-store.ts:320-336` 的 `parseRule`）对多出来的字段是否保留，未核实，PA5 先看。
- **任务范围的规则**：不进规则库，由会话日志折叠（`core/session/approval.ts:46-67`）。来源不用新字段：同一个 `approvalId` 的请求事件里已经有工具名（`core/security/approval-audit.ts:83-95` 写入的 `approval.requested`），而生成会话规则的裁决事件带同一个 `approvalId`（`host-approval-policy.ts:50-64`）。折叠时把两者连起来即可。

归属 = 规则来源的工具名，在调用方插件清单 `declares.tools[].id` 里。取清单的写法照 `host/plugin-session-tools.ts:106-109`。平台不读任何具体插件标识。

没有来源的存量规则（本期之前建的、在安全中心手工新建的、从别的规则复制提升的）不归任何插件，端口不返回。复制与提升时来源字段是否跟着走未核实（`app/features/security/ui/SecurityRulesPane.tsx:190-207` 的 `duplicate`），PA5 定：建议不跟着走，手工操作产生的规则归用户自己。

### 4.3 任务范围的授权怎么列、怎么撤

**列。** 宿主对当前用户的每个工作区、每个未归档任务，读会话日志并折叠出仍然生效的会话规则连同来源工具名，再按归属过滤。

- 要一个与 `foldSessionApprovalRules`（`core/session/approval.ts:38-44`）并排的折叠，多带出工具名；两者共用 `foldInto` 的判据，不写第二套。
- 任务的列举与标题走宿主现成的会话列举（`host/session-list.ts:46-80` 一带，读了前 80 行）。工作区名称的取法未核实。

**成本是这个方案最大的未知数。** 每次打开设置页要把所有未归档任务的日志各读一遍。PA5 第一步先量：本机真实数据下一次列举要多久。

- 可接受就直接读。
- 不可接受就在宿主里按任务缓存折叠结果，按日志末序号增量续读。`createSessionApprovalRuleReader` 已是这个形状（`core/session/approval.ts:8-35`）。
- 不拿中央审计当索引：审计有保留期，早于保留期的授权会漏。

**撤。**

- 工作区与用户级：走规则库的删除，与安全中心同一个函数（`host/host-security.ts:211-218` 的 `deleteRuleFor`）；治理审计由存储层的提交前钩子自动写（`:56-71`）。
- 任务范围：往该任务的会话日志追加一条裁决事件，带 `ruleActive: false` 与同一个规则标识。折叠据此删除（`core/session/approval.ts:58-61`；字段语义见 `core/session/types.ts:338-339`）。先例是发布失败时的回滚（`host-approval-policy.ts:66-81`）。来源写用户。另由宿主补一条治理审计，同 `:63-71` 的形状。
  - 对正在运行的任务也即时生效：策略每次裁决都重读会话规则（`host-approval-policy.ts:151-158`）。
  - 往一条可能正在运行的会话日志上另开上下文追加，已有先例（`host/plugin-session-permission.ts:134`）。
  - 未核实：应用的转录投影遇到一条没有对应请求的裁决事件会不会画出东西。PA5 动手前读应用侧对 `approval.resolved` 的投影。

### 4.4 与安全中心的关系

同一份数据，两个入口。

- 工作区规则：两边读写同一个规则库。在任一边撤销，另一边重新读取后即不见。
- 任务范围的规则：安全中心今天不列（`host/host-security.ts:128-137` 的 `rulesFor`），也没有撤销按钮（`SecurityRulesPane.tsx:210` 对会话规则不渲染）。本期只让插件页能列能撤，不改安全中心。
- 插件页只显示允许、且范围是工作区或任务的行。文字 30、31 只有这两种；用户级的行没有已批文字，不显示，见 §10。

### 4.5 插件侧

- 两个新 control：列举、撤销。
- 设置页加一组，按初稿 S6：行、行尾按钮、确认气泡、空态、撤销失败、读取失败沿用本页现有提示（`插件/src/surface/BrowserSettings.tsx:105-110`）。
- 站点字符串由匹配目标换算，用现成的 `originOfMatcher`（`插件/src/authority/site.ts:76-82`）。
- 端口缺席（宿主没给）时这一组显示读取失败的现有提示，不新增文字。

---

## 5. S7 清除浏览数据

### 5.1 怎么清

| 做法                                     | 评价                                                                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **甲：关浏览器，等进程退出，删资料目录** | 推荐。彻底，与文字 13「登录状态与网站数据」相符；关闭与等退出是现成的（`playwright-driver.ts:182-185`；`插件/src/kernel/process-exit.ts`） |
| 乙：经调试协议清存储                     | 不取。没有一条命令能清全部站点数据，逐站点清要先枚举站点；已存密码与自动填充清不到；还要求浏览器起得来                                     |

实现：`插件/src/kernel-registry.ts` 加 `reset(userId, wipe)`：

1. 摘掉登记。
2. 关内核并等退出。
3. 执行 `wipe`。
4. 期间到来的 `acquire` 排在它后面，照现有 `retired` 的写法（`:14-20`、`:36-47`）。否则一个中途到来的工具调用会在删到一半的目录上把浏览器拉起来。

`wipe` 只删 `profile` 子目录（`插件/src/runtime.ts:76`），不动同目录下的设置文件。路径来自插件自己的数据目录句柄，不越界。

新 control `browser-automation.settings.clear`；界面按初稿 S7。

### 5.2 进行中的会话与标签页

全部关闭：

- 内核登记清空（`插件/src/kernel.ts:57` 的 `onGone`）。
- 在途调用以「浏览器已关闭」或动作失败收场。
- 工具层的标签页站点缓存靠现有的失败后对齐收拾（`插件/src/tool/perform.ts:88-101`）。
- 在途的接管卡不受影响，用户点「已完成」后那次快照报标签页不存在。
- 站点授权不受影响。

### 5.3 失败情形与文字 40

- 浏览器进程没退干净，文件被占用删不掉。POSIX 上宽限期后会强杀（`process-exit.ts:5-8`），基本不会发生。Windows 上不核对进程是否退出（同文件第 9 行），删目录可能失败。此时文字 40 的下一步「请关闭此浏览器的所有窗口后重试」**成立**。
- 其他失败（目录权限等）下这句的下一步无效。概率低，接受，记进已知口子。

结论：做法甲之下文字 40 成立，不用改。

### 5.4 确认对话框需要多一句

需要。清除会关掉各任务里已打开的网页，而已批 13 只说了删除什么。建议的新句（**待批，不在已批 21 条内**）：

> 各任务中已打开的网页将一并关闭。

未获批之前有两条路，都要用户选：不加这一句照做（用户会发现标签页没了）；或先不做 PB6。

---

## 6. 切片与顺序

每片独立提交。四件事：文件、先写的失败用例、变异、Wire。平台片的夹具一律用「示例工具甲、乙」「示例插件甲、乙」。

依赖图：

```
PB6（独立）
PA1 → PA2
PA1 → PB1 → PB2
PA3 → PB3 → PB4
PA4 ────────┘（引擎会话里出卡）
PA5 → PB5
全部 → PC1
```

可并行：PA1、PA3、PA5、PB6 四条互不相干；PA4 与 PA3 都动宿主的提问通道，放同一个人或先后做。

### PA1 平台：单次放行与操作说明（core、host）

- 文件：`core/tools/types.ts`、`core/security/types.ts`、`core/loop/pipeline.ts`、`core/security/approval-authorization.ts`（`requestOf`）、`core/security/approval-audit.ts`、`core/protocol/requests.ts`、`core/protocol/security.ts`、`core/protocol/version.ts`、`host/permission-frame.ts`；用例在 `packages/topos-core/test/loop/`、`test/security/`、`packages/topos-host/test/`（具体文件名未核实，按现有镜像放）。
- 先写的失败用例：自主审批模式、有应答通道，示例工具甲声明 `effect: 'external'` 且 `userOnceOf` 回真 → 应答方收到一次请求，候选只有「允许一次」；应答允许 → 执行一次。同一件工具 `userOnceOf` 回假 → 不出请求直接执行。
- 其余用例：
  - 完全访问沙箱下同样出请求。
  - 已有匹配的工作区允许规则时仍出请求。
  - 只读沙箱直接拒且不执行。
  - 无人值守判无通道，带预批准也不放行。
  - `userOnceOf` 为真而副作用是 `read` → 不执行（§1.1 的坑）。
  - `userOnceOf` 抛错 → 不执行。
  - `actionOf` 的返回出现在请求的 `action` 与中央审计里，超长截断、换行折叠。
  - 请求带 `userOnce` 与 `toolTitle`。
  - 宿主发出的帧里三个字段都在。
  - 会话权限请求的既有用例全绿。
- 变异：`authorize` 不传 `userOnce`（预期红第一条与规则、完全访问那几条）；去掉只读效果的封口；`permission-frame.ts` 不带新字段；`requestOf` 不带 `userOnce`。
- Wire：真实调用者在 PB1。本片从宿主提交入口用示例插件跑一条（示例工具甲由示例插件贡献），断言落在宿主发出的帧上。

### PA2 平台：审批面板（app、cli）——界面片，对应 S5

- 文件：`app/features/conversation/ui/requests/ComposerPermissionAnswer.tsx`、`…/model/requests/approval-presentation.ts`、`composer-permission.module.css`；`packages/topos-cli/src/view/requests.ts`、`src/render/prompt.tsx`（只加 `action` 一行）；对应用例。
- 先写的失败用例：请求只有一个「允许一次」候选且带 `userOnce` → 面板里没有范围展开、没有拒绝说明那一段、有单次说明那一段；按 `data-` 属性断言，不断言文字。
- 其余用例：带 `action` → 有操作行；不带 → 没有；带 `toolTitle` 且无类别 → 标题取它；带类别 → 仍按类别；多候选的普通卡与今天逐项相同。
- 变异：范围展开恒渲染；单次说明不看 `userOnce` 而看候选个数（用「多候选但带 `userOnce`」的构造用例区分）。
- 前置：先看内置工具有无展示标题（§1.3）。
- 真机截图：S5 的 B 帧（敏感动作卡）与 A 帧（普通站点卡，确认没被改坏），亮、暗、窄窗；另拍一张引擎越界申请卡（它也受影响）。

### PA3 平台：自报取消与提问撤回（core、host）

- 文件：`core/tools/types.ts`、`core/loop/pipeline.ts`；`host/run-driver.ts`（`askResponderOf`）；用例。
- 先写的失败用例：示例工具甲返回失败并自报取消、信号未中止 → 结局 `cancelled`，工具结束帧的状态是取消，这一轮继续到下一步。
- 其余用例：成功结果带这个字段 → 仍是成功；自报取消不进失败分类；提问停着时发起方的信号中止 → 该槽从待答名单里消失，发起方拿到取消，之后再答这一槽不成功；已答的槽上信号中止是空操作。
- 变异：管线忽略该字段；应答通道不监听信号。
- Wire：提问撤回从宿主提交入口用内置提问工具即可触发（把它的时限调短），不依赖插件。

### PA4 平台：会话工具访问的提问通道（host）

- 文件：`host/plugin-session-tools.ts`；可能从 `host/plugin-session-control.ts` 抽出与 `ask` 共用的一小段；`packages/topos-host/test/plugin-session-tools.test.ts`。
- 先写的失败用例：示例插件甲认领会话，示例插件乙的示例工具乙在执行中提问 → 宿主发出一帧输入请求；经宿主应答 → 工具拿到答案。
- 其余用例：与一张停着的审批卡同时发生时一次只出一张；用户停止 → 槽兑现为取消；认领收回后回不可用；无人值守仍无工具；调用方信号中止 → 撤卡。
- 变异：不排队；不登记进 `claim.asks`（预期红「停止后兑现」）；不认信号。
- 同步文档：`research/session-tools-interface.md` 与 `tasks.md` 第 125 行那条口子。

### PA5 平台：工具审批规则端口（contract、node-api、core、host）

- 文件：新 `packages/topos-plugin-node-api/src/tool-approvals.ts`、`src/index.ts`；`packages/topos-plugin-contract/src/session-declarations.ts`（或并排新文件）、`types.ts`；`core/protocol/security.ts`（`origin`）、`core/security/approval-store.ts`、`core/session/approval.ts`；`host/host-approval-policy.ts`、`host/host-security.ts`、新 `host/plugin-tool-approvals.ts`、`host/plugin-platform-context.ts`；用例。
- 前置核实（不写产品代码）：列举成本实测；`parseRule` 是否保留未知字段；应用对孤立裁决事件的投影；工作区名称与任务标题的取法；复制与提升规则时来源是否跟着走。
- 先写的失败用例：示例插件甲贡献示例工具甲，用户在它的卡上选了工作区范围 → 甲的端口 `list()` 有这一条，带工作区名；示例插件乙的端口没有。
- 其余用例：
  - 选任务范围 → 有一条，带任务标题。
  - `revoke` 工作区那条 → 安全中心的规则列表里也没了，治理审计多一条。
  - `revoke` 任务那条 → 同一任务里下一次调用重新出请求。
  - 乙拿甲的句柄去撤 → 假，规则还在。
  - 没声明的插件拿不到端口。
  - 协议 1.16 的清单写了声明 → 解析报错。
  - 没有来源的规则不出现。
  - 归档的任务不出现。
- 变异：归属过滤去掉；撤销不校验归属；会话撤销不写 `ruleActive: false`；来源不盖章。
- Wire：从宿主的 `plugin.call` 入口调示例插件的 control，断言落在答复与规则库上。

### PB1 插件：敏感提交判定

- 文件：`插件/src/kernel/sensitive.ts`、`driver.ts`、`playwright-driver.ts`、`operations.ts`、`types.ts`、`errors.ts`；新 `插件/src/authority/sensitive-refs.ts`（按会话、标签页、快照代次的缓存）；`插件/src/tool/browser-tool.ts`、`perform.ts`、`result.ts`、`copy.ts`（文字 26、27）；用例与 `test/kernel/support/fake-driver.ts`、`static-site.ts`。
- 先写的失败用例（真实浏览器集成，本机静态页）：页面有一张带密码框的表单 → 快照之后对提交按钮的 `click`，工具的 `userOnceOf` 为真、`actionOf` 是「含密码」那一类；对页面上另一个无关链接为假。
- 其余用例：
  - 银行卡表单。
  - 回车隐式提交。
  - 无表单页面的按钮。
  - 只有验证码字段的表单不触发。
  - 取事实失败按敏感。
  - 快照后页面脚本加了密码框，未按敏感放行的 `click` 被执行时复核拒绝且页面没有收到点击。
  - 重新快照后同一动作为真。
  - 会话结束后缓存清掉。
- 变异：复核去掉（预期红「页面没有收到点击」）；表单内只看第一个字段；判不出来按不敏感；回车不算。
- Wire：工具用例走 `test/support/tool-harness.ts`，带真实闸门，断言自主模式下出请求。

### PB2 插件：上传

- 文件：`插件/src/tool/input.ts`、`browser-tool.ts`、`perform.ts`、`result.ts`、`copy.ts`（文字 28）；`kernel/driver.ts`、`playwright-driver.ts`、`operations.ts`、`types.ts`；用例。
- 先写的失败用例：工作区外的路径 → 预检或执行失败，页面的文件输入框没有文件。
- 其余：工作区内文件 → 自主模式下出请求、允许后输入框里是那个文件；目标不是文件输入框 → 如实失败；只读沙箱被拒；`actionOf` 带文件名末段。
- 变异：不做工作区判定；`userOnceOf` 对上传回假。

### PB3 插件：接管动作

- 前置探针：把后台开出的标签页带到前台（§3.4）。
- 文件：`插件/src/tool/input.ts`、`browser-tool.ts`、新 `tool/handoff.ts`、`result.ts`、`copy.ts`（文字 20–24）、`runtime.ts`（取 `config.ask`）；`kernel/kernel.ts`、`types.ts`、`driver.ts`、`playwright-driver.ts`（带到前台）；新 control 与 `plugin.ts`、`package.json`、`distribution/topos-plugin-bundles.json`；用例。
- 先写的失败用例：提问通道答「已完成」→ 结果成功且带一份新快照，通道收到的请求带本插件的界面标识与站点。
- 其余：
  - 答取消 → 失败且自报取消。
  - 到时限 → 失败、不自报取消、通道收到的信号已中止。
  - 通道缺席或回不可用 → 失败。
  - 运行中止 → 信号中止。
  - 等待期间同一会话的另一个调用不被堵住（钉「在站点队列之外等待」）。
  - 完成后页面在别的站点 → 不返回内容。
  - 用户取消后立刻再发起 → 不出卡。
  - 带到前台的 control 对不属于该会话的标签页拒绝。
- 变异：等待包进 `withGrant`；超时也自报取消；完成后不重新快照；归属校验去掉。
- Wire：主模型会话下从宿主提交入口跑一条（假模型发起接管，经宿主应答）；引擎会话那条等 PA4。

### PB4 插件：接管卡界面——界面片，对应 S4

- 文件：新 `插件/src/surface/handoff/`（独立页面入口与组件）、`surface.css`、`vite.surface.config.ts`、`package.json`（新界面声明）、`plugin.ts`、发行清单、`gallery/preview.tsx`；界面用例。
- 先写的失败用例：点主按钮 → 发出带 `done` 的作答；点「打开浏览器」→ 调了带到前台的 control 且没有作答；Esc → 作答取消。
- 变异：「打开浏览器」同时作答；Esc 不处理。
- 真机截图：S4 亮、暗、窄窗；工具行的已取消、超时、无法显示三态各一；降级为内置选择题时一张；Codex 与 Claude 会话里各一张（依赖 PA4）。

### PB5 插件：已授权的网站——界面片，对应 S6

- 文件：新 `插件/src/approvals-control.ts`、`settings-methods.ts`、`plugin.ts`、`package.json`（control、`toolApprovalAccess`、协议 1.17）、发行清单；新 `surface/SiteGrants.tsx`、`BrowserSettings.tsx`、`browser-status.ts`（文字 30–34）、`surface.css`、`gallery/preview.tsx`；用例。
- 先写的失败用例：端口给两条（工作区、任务各一）→ 列表两行；在气泡里确认撤销第一行 → control 以那一行的句柄被调用，该行消失。
- 其余：空态；撤销失败行保留并出提示；端口缺席走读取失败；拒绝规则与用户级规则不显示；撤完最后一行即空态；确认前不调用 control。
- 变异：不经确认直接撤；失败也删行；不过滤拒绝规则。
- 真机截图：S6 有数据、空态、确认气泡、撤销失败，亮、暗、窄窗。

### PB6 插件：清除浏览数据——界面片，对应 S7

- 文件：`插件/src/kernel-registry.ts`（`reset`）、`runtime.ts`、`settings-control.ts`、`settings-methods.ts`、`package.json`、发行清单；`surface/BrowserSettings.tsx`、`browser-status.ts`（文字 35–40，及 §5.4 获批后的那一句）、`gallery/preview.tsx`；用例。
- 先写的失败用例（真实浏览器集成）：写入一个持久 Cookie 后清除 → 重新打开同一页面读不到它；设置文件仍在。
- 其余：清除期间到来的 `acquire` 等清除完成后拿到新内核；清除后旧会话的标签页调用按标签页不存在或已关闭失败；删除失败 → control 答失败、登记仍可用；浏览器没在运行时也能清；界面的确认、进行中、完成、失败四态。
- 变异：`acquire` 不等 `reset`；删整个数据目录（预期红「设置文件仍在」）；不等进程退出就删。
- 真机截图：S7 入口、对话框、进行中、完成、失败，亮、暗。

### PC1 收尾

- 两款引擎各一轮：接管卡出得来、敏感提交在完全放行档下出卡。
- Wire 核对：从真实会话入口到上屏，四项能力各一次。
- `design.md` §13 追记实现偏离；§13.2 各条收口。
- `tasks.md`：P3 勾选与新增口子；`research/kernel-interface.md`、`research/session-tools-interface.md` 同步。

---

## 7. 平台中立性自查

### 7.1 逐项

| 新增的平台名词或字段                                                                                      | 没装浏览器插件时的意义                             | 另一个假想使用者                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ToolSecurityDeclaration.userOnceOf`                                                                      | 一件工具里个别调用不可逆，不该被长期授权代放行     | 外部工具服务网关里「发送」「付款」「删除远端资源」一类调用（MCP 网关今天已在用 `effectOf` 做同类细化，`packages/topos-plugin-mcp/src/gateway.ts:87`） |
| `ToolSecurityDeclaration.actionOf`、`ApprovalSubject.action`、`PermissionRequest.action`、审计的 `action` | 审批卡上说清这一次要做什么                         | 消息通道类工具的「向某人发送消息」                                                                                                                    |
| `PermissionRequest.userOnce`                                                                              | 这张卡只能允许一次                                 | 引擎越界申请卡，今天就是                                                                                                                              |
| `PermissionRequest.toolTitle`                                                                             | 卡头显示工具的展示名而不是内部名                   | 所有带展示标题的插件工具                                                                                                                              |
| `ToolResult.cancelled`                                                                                    | 工具在执行中问了用户，用户当场取消                 | 技能安装、外观更改这两件已有的「先问再做」工具                                                                                                        |
| 提问应答通道认撤回信号                                                                                    | 发起方不再等时卡要收走                             | 内置提问工具的两分钟超时，今天卡不收                                                                                                                  |
| 会话工具访问的提问通道                                                                                    | 被桥接的工具在执行中提问                           | 任何声明了对会话开放、又要当场确认的工具                                                                                                              |
| `ApprovalRule.origin`                                                                                     | 这条规则是哪件工具的卡产生的                       | 安全中心将来按工具筛规则                                                                                                                              |
| `PluginToolApprovalAccess`、`declares.toolApprovalAccess`                                                 | 插件在自己的设置页里列出并撤销由自己工具产生的授权 | 外部工具服务插件按服务列出已授权的调用                                                                                                                |
| 文字 25「本次操作：{…}」、29「此操作每次都需要您确认，不能设为长期允许。」                                | 中性，不含任何领域词                               | 同上                                                                                                                                                  |

平台里不出现：浏览器、网站、站点、接管、登录、表单、密码、支付、上传，及其英文对应词。平台夹具用「示例工具甲、乙」。

### 7.2 一个要正面回答的质疑

「这五个原语是不是只因为浏览器插件才存在？」

- 单次放行在策略层早已存在，本期只是多一个置位处。
- 提问撤回修的是内置提问工具今天就有的缺口。
- 自报取消对应的结局取值早已存在，审批取消就是它。
- 会话工具访问接提问通道，是把 P2 明文留下的口子补上（`tasks.md` 第 125 行）。

真正由本期需求催生的是规则来源与工具审批规则端口。它目前只有一个真实消费者，另一个是假想的。按 `control/rules/plugin-boundary.md`「正确出口」表末行的标准（领域无关、至少两个消费者、没装任何插件也成立），第二条差一个真实消费者。用户已裁决「平台加中性接口」，这里如实记下：评审时这一条靠裁决成立，不靠两个消费者。

### 7.3 会触发的门禁

`packages/topos-plugin-acceptance/test/package/` 下：

| 门禁                                                                                                                   | 触发原因                                  | 应对                                                |
| ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | --------------------------------------------------- |
| `platform-neutral-vocabulary`、`platform-plugin-ownership`                                                             | 平台包新增代码、注释、用例名              | 按 §7.1 的词表写；红了改措辞，不改守卫              |
| `platform-test-tree-isolation`                                                                                         | 平台新用例                                | 只用中性夹具，不引带清单的包                        |
| `bundled-manifest-contract`                                                                                            | 插件清单加 control、界面、声明、协议 1.17 | 清单可解析                                          |
| `distribution-catalog`                                                                                                 | 发行清单要同步                            | `distribution/topos-plugin-bundles.json` 逐字段一致 |
| `tool-descriptor-coverage`                                                                                             | 工具声明未变，应不受影响                  | 确认即可                                            |
| `plugin-no-platform-path`、`plugin-cross-package-boundary`、`plugin-no-platform-layout`                                | 插件新文件、删资料目录、上传读工作区文件  | 路径只经数据目录句柄与工具上下文的解析器            |
| `plugin-display-vocabulary`、`plugin-control-scope-neutrality`、`bundled-config-surfaces`、`config-surface-neutrality` | 新 control 与新界面可能命中               | 断言内容未读，PB3、PB5 动手前先看各自守什么         |
| `local-engines-*` 一组                                                                                                 | PA4 动会话控制相关代码                    | 断言内容未读，PA4 先看                              |

其他：

- `control/rules/core-modules.json`：core 新增源文件是否要登记未核实；要登记即属控制面变更，见 §10。
- 界面路径改动触发真机证据门禁（`control/rules/ux-design-workflow.md`「真机证据」）：PA2、PB4、PB5、PB6 四片。

本方案不需要新增任何存量豁免；实现中发现要加，停下来回到设计。

---

## 8. 不在本期

- `screenshot`、`clickCoords`、`batch`（`tasks.md` P3 第 78、79 行）：不属于四项能力，另排。
- 工具自动判定登录页并发起接管。
- 安全中心列出与撤销任务范围的规则。
- 敏感判定扩到验证码表单、跨域内嵌框架里的支付字段。
- 命令行端的面板其余四项改动。
- 审计日志里显示工具展示名而不是内部名（`core/security/approval-audit.ts:66` 的摘要用的是工具名）。
- 接管卡倒计时、页面缩略图、全部撤销、搜索筛选（`design.md` §13.4 已列）。
- 浏览器空闲回收（P4）；届时须把在途接管算作活动。

---

## 9. 风险与未核实项

### 9.1 风险

1. **已授权的网站列表可能不全。** 站点类允许规则不分工具（§0.2 末行）：用户在别的工具的卡上长期允许过同一个站点，本插件的工具同样被放行，但那条规则来源不是本插件，列表里没有。反过来，在本页撤销的规则若同时被别的工具依赖，那件工具下次也会重新询问。前者让空态那一句（已批 10）在少数情况下与事实不符。彻底解决要让允许规则带工具维度，是策略语义的改动，不在本期。
2. **用户取消接管不计失败预算**（§2.4）。平台没有刹车，靠插件自己的限制。
3. **敏感提交判定是启发式**，漏判清单见 §1.4。裁决 D6 的保证因此是「判得出的支付与密码表单在任何档位下都问」，不是「所有」。
4. **快照变慢**：每份快照多一步提交事实收集。优化的效果未实测。
5. **Codex 下的长等待**：`tasks.md` 第 154 行记着，Codex 的代码执行工具嵌套调用约 30 秒后会先把「仍在运行」交回模型。接管要等几分钟，真实模型会不会继续等没有测过。轮次结束而调用仍在途时，卡还在，用户点「已完成」后结果无处可送。PC1 必须实测；不行的话引擎会话里的接管只能落到「无法显示」一态。
6. **运行时间预算**：循环有可选的时间预算，会给工具信号加截止（`core/loop/time-budget.ts:17-27`）。宿主是否给主运行设了预算未核实；设了的话接管会被它提前中止，结局是「已取消」。
7. **清除浏览数据关掉全部标签页**，在途调用失败（§5.2）。
8. **列举任务范围规则的成本**（§4.3）。

### 9.2 未核实的事实（哪一片动手前先核实）

| 事实                                                                                                             | 片            |
| ---------------------------------------------------------------------------------------------------------------- | ------------- |
| 审计字段名表（`core/security/security-audit.ts:97` 附近）的作用，`action` 要不要进表                             | PA1           |
| 插件运行时有没有哪一层逐字段重建工具的 `security`（读到的读取点只有 `pipeline.ts:327` 一处，没有全仓排查包装层） | PA1           |
| 内置工具有没有展示标题；卡头今天是否真的显示内部工具名                                                           | PA2           |
| `ComposerPermissionAnswer.tsx` 现有用例的断言方式                                                                | PA2           |
| 应答通道撤回后，应用里那张历史卡的呈现（预期卡头「提问记录」）                                                   | PA3           |
| `plugin-session-tools.ts:224` 给运行附件的通道要不要一并换                                                       | PA4           |
| `parseRule` 与规则保存路径是否保留 `origin`；复制与提升规则时是否带走                                            | PA5           |
| 应用对没有对应请求的裁决事件怎么投影                                                                             | PA5           |
| 工作区名称、任务标题、归档判定在宿主里的取法；列举成本                                                           | PA5           |
| core 新增源文件是否要登记进 `control/rules/core-modules.json`                                                    | PA1、PA5      |
| 提交事实收集的页面内实现对影子节点、`form` 属性关联的覆盖                                                        | PB1           |
| 「点了才弹文件选择器」的上传在驱动库里的做法                                                                     | PB2           |
| 把后台标签页带到前台的做法与是否抢到前台（macOS；Windows 未验证）                                                | PB3           |
| 工具行下的原因在真机上显示整段正文的样子                                                                         | PB3           |
| 输入请求槽能否用内嵌执行；独立页面入口的构建配置（MCP 的多入口配置未细读）                                       | PB4           |
| 宿主对界面会话令牌调 control 的校验；卡内焦点与 Esc                                                              | PB4           |
| Windows 上关闭后删资料目录是否稳定                                                                               | PB6           |
| `plugin-display-vocabulary` 等四个门禁、`local-engines-*` 一组守什么                                             | PB3、PB5、PA4 |
| Codex 真实模型下几分钟的工具等待                                                                                 | PC1           |
| 宿主是否给主运行设时间预算                                                                                       | PB3           |

---

## 10. 需要用户本人确认的事项

**安全面**

1. 工具审批规则端口（PA5）：声明了 `toolApprovalAccess` 的插件可以读到由自己工具的卡产生的审批规则（含目标、工作区名、任务标题），并撤销它们。撤销只会收紧。是否同意这条新通道，以及是否要求清单声明（推荐要）。
2. 工具自报取消不计失败预算（§2.4）。接受，还是不加这个字段、取消的工具行显示「失败」。
3. 单次放行置位而副作用是只读时按审批失败拒绝（§1.1）。这是对所有工具作者的一条新约束。

**控制面**

4. 若 core 新增源文件须登记进 `control/rules/core-modules.json`，该文件的改动需用户批准。是否需要未核实。
5. 进程授权策略：本期不动。删资料目录、带窗口到前台都不新增进程。

**新增文字（超出已批 21 条）**

6. 清除确认对话框多一句（§5.4），建议稿「各任务中已打开的网页将一并关闭。」，待批。
7. 用户级规则的行没有已批文字，本方案不显示这类行。要显示须新批一句范围文字。
8. 「打开浏览器」在接管卡上失败时没有文字，本方案不提示。要提示须新批一句。

**产品决定**

9. 接管等待时限，建议 8 分钟（§2.2）。
10. 命令行端只显示「本次操作」一行，其余面板改动不跟（§1.3）。
11. 风险 1：列表不全的情形是否接受。
12. `design.md` §13 的两处措辞更正（历史卡卡头、「打开浏览器」的含义）与 §0.2 的出入，由落盘方一并写回。

**新依赖**：无。

---

## 11. PA5 落地记录：前置核实与给 PB5 的接口说明

写于 2026-12-03，PA5 实现时补记。没有一条推翻 §4 的前提。

### 11.1 前置核实的结论

| 事项                         | 结论                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 列举成本                     | 本机真实数据：1 个工作区、58 个会话目录、约 39 MB、1.8 万条事件、其中 2418 条审批裁决。只读地逐行读文件加 `JSON.parse` 约 180 毫秒（单次，未经宿主路径）。按 §4.3 判为可接受，直接读、不缓存。真实数据没有复制出来经宿主整条路径量（复制用户数据的操作被权限拦下）。                                                                                                                                     |
| `parseRule` 是否保留未知字段 | 保留：`parseRule` 校验必需字段后原样返回整个对象，`save`、`setEnabled`、`recordHit` 都是展开旧值再写；宿主保存前的规整（`normalizedRuleFor`）同样展开。`origin` 无需改存储层即可往返。                                                                                                                                                                                                                   |
| 应用对孤立裁决事件的投影     | 对话转录：`approval.resolved` 走默认分支，投影成码为 `topos.replay.approval.resolved` 的提示，应用按前缀 `topos.replay.` 静默（`notice-fields.ts` 的 `MUTED_NOTICE_PREFIXES`），不画任何东西；它只把裁决记进按审批编号的表，供同编号的工具结果取状态。撤销事件另起审批编号，不碰原请求的那一格。诊断回放里会多一条审批裁决条目。宿主的「是否有未决审批」只在请求事件上加、裁决事件上减，孤立裁决不影响。 |
| 工作区名称、任务标题、归档   | 工作区：`listVisibleWorkspaces`（系统配置里登记的名称，缺省取工作区清单名，隐藏的不列）。任务：`host.listSessions(工作区)`，它本身就排除已归档（`restoredSessionsOf` 查归档标记）与插件声明不进列表的会话，标题取用户命名、插件展示、自动标题、首句用户话的第一个，可缺省。                                                                                                                              |
| 复制与提升时来源是否跟着走   | 应用侧 `copiedRule` 是展开原规则，会带着 `origin`；宿主 `security.rule.save` 原样收下客户端给的规则。按 §4.2 的建议，在宿主入口（`security-rpc.ts` 的 `ruleOf`）剥掉 `origin`：经安全中心保存的规则（新建、复制、提升）一律没有来源，客户端也伪造不了来源。                                                                                                                                              |
| core 新文件登记              | core 没有新增源文件；node-api 与 contract 在 `control/rules/core-modules.json` 里按目录登记（`packages/topos-plugin-node-api/src/`、`packages/topos-plugin-contract/src/`），新文件落在其下，不涉及控制面改动。宿主新文件不在该表的登记范围内。                                                                                                                                                          |

### 11.2 与 §4、§6 的偏离

- 会话规则的来源不另写一个并排的折叠：`foldSessionApprovalRules`（完整重放）多带一个按审批编号记工具名的表，增量读取器不传这张表、行为不变。两条路仍共用 `foldInto` 的判据。
- 撤销任务范围规则时另起审批编号（§4.3 的先例是沿用原编号），理由见上表第三行。
- 停用的规则不列（§4.1 的签名里没有启用状态，列出来插件也分不出它不生效）。
- `session.title` 可缺省：任务还没有标题时没有可给的值，空串会被当成标题。
- `list` 也返回用户级规则；插件页按 §4.4 只显示工作区与任务范围的允许规则，过滤在插件侧。

### 11.3 给 PB5 的接口说明

- 取法：插件清单写 `"toolApprovalAccess": true`，协议至少 `1.17`；control 处理函数里取 `context.toolApprovals`，缺省即宿主没给（未声明或旧宿主），按 §4.5 走读取失败的现有提示。
- 类型（`@topos/plugin-node-api` 导出）：

  ```ts
  interface PluginToolApprovalRule {
    readonly id: string; // 不透明句柄，只用于 revoke
    readonly effect: 'allow' | 'deny';
    readonly scope: 'user' | 'workspace' | 'session';
    readonly matcher: ApprovalMatcher; // 原样，站点由 originOfMatcher 换算
    readonly toolName: string;
    readonly createdAt: string;
    readonly workspace?: { readonly id: string; readonly name: string }; // 工作区与任务范围有
    readonly session?: { readonly id: string; readonly title?: string }; // 只有任务范围有
  }
  interface PluginToolApprovalAccess {
    list(): Promise<readonly PluginToolApprovalRule[]>;
    revoke(id: string): Promise<boolean>;
  }
  ```

- 文字 30 用 `workspace.name`，文字 31 用 `session.title`；`title` 缺省时没有已批文字，PB5 要决定怎么显示（建议拿来批，或不显示该行）。
- `list` 只含仍生效（启用）的、来源工具在本插件清单里的规则；排序不保证，按需自己排。
- `revoke`：句柄不在本插件此刻能列出的规则里（别家的、已撤销的、编造的）答 `false`、不改动任何东西；成功答 `true`。读写失败以拒绝的 Promise 收场。撤销任务范围的规则对正在运行的那个任务下一次调用即生效。
- 两个方法每次都把各任务日志完整重放一遍，本机数据量下是百毫秒级；不要在渲染循环里反复调。
