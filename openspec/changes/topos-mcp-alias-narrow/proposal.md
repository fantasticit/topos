# 白名单别名按命中集合收窄入口工具

> **已被取代**（2026-10-16）：别名与收窄回收进 `@topos/plugin-mcp`，core 的 `whitelistAliases` /
> `narrowTo`、`plugin-runtime` 的 `wrappedNarrowing` 已删除，见 `topos-mcp-whitelist-in-plugin`。
> 下表的行为原样保留。`precheck` 与 `effectOf` 仍在 core，**待第二消费者**时复核。

## 症状

MCP 按需加载（`topos-prompt-hygiene-and-web-access` design §2.3）后，一台服务器在工具表里只占
一件入口工具 `mcp_<id>`，白名单里写的远程工具名（`mcp__<id>__<tool>`）经 `Tool.whitelistAliases`
对上入口。专家只写 `mcp__notes__search`，拿到的却是整件 `mcp_notes`：名字索引列出全部工具，
`describe` / `call` 能碰该服务器的**任何**一件。eager 时代「写一件只给一件」的承诺被放宽成
「写一件给整台」——派生运行（子代理、团队成员）走的是同一个出口，同样放宽。

## 裁决

`Tool` 加一个可选方法 `narrowTo(aliases): Tool`。`instantiateExpertTools`（专家白名单的唯一
实现，`expertScoped` 出口裁剪调的就是它）记下每件工具是被**真名**点到还是只被**哪几个别名**
点到：

| 白名单写了什么                                             | 拿到什么                                           |
| ---------------------------------------------------------- | -------------------------------------------------- |
| 入口真名 `mcp_notes`                                       | 原件（全部工具）                                   |
| 全部别名（含通配 `mcp__notes__*`，解析时已展开成全部别名） | 原件                                               |
| 一部分别名                                                 | `narrowTo(命中的别名)`：只承载那几件的同名入口     |
| 一个都没写                                                 | 拿不到                                             |
| 工具没声明 `narrowTo`                                      | 点到任一别名即原件（旧行为，对不会收窄的工具不变） |

MCP 入口实现 `narrowTo`：按命中的真名过滤成员、重造一件入口，于是名字索引、`describe`、`call`、
`security.target` 与 `whitelistAliases` 全部只认收窄后的成员——它们本来就都由成员表派生，
不需要逐处再裁。收窄出来的是新对象，而运行时按对象登记归属（审批档位、服务器、是不是入口），
所以入口多一个 `onNarrowed` 钩子，由 `runtime.ts` 把新对象登记进同一份归属表；否则审批边界
认不出它，服务器级 `ask` 就被收窄绕过去了。

### 必然失败的调用不进审批

收窄之后，入口仍会收到指向成员表外的 `call`（被收窄裁掉的、根本不存在的名字），或不带
`tool` 的 `call`。它们执行时必然以 `invalid-input` 失败，但此前会先进审批：`ask` 服务器弹出
一张写着远程工具真名、看似正常的卡，用户选「始终允许」就留下放行那件工具（缺 `tool` 时是
整台服务器）的持久规则——被注入的子代理可以借此让用户替它放行白名单外的工具。

core 原先**没有**审批前校验入参的口子：`security.target` 返回 `undefined` 时闸门退回
`exact-call` 缺省匹配器，照样审批；标准模式下 `external` 效果无论边界判定如何都会询问。
所以哨兵目标只能让卡上的规则匹配不上，**卡照样会弹**。为此给 `Tool` 加一个领域无关的
可选方法 `precheck(input): ToolResult | undefined`：管线在审批之前调用它，返回失败即不进
审批、不执行，以那条结果收场（与「入参不是合法 JSON 不进审批」同一条规矩）。入口的
`precheck` 与 `execute` 共用同一个 `rejectionOf`，未收窄的入口对不存在的名字同样处理。
`security.target` 对成员表外的名字仍落到那个名字上，作为别处拿它去审批时的兜底。

### `describe` 按只读审批

实测（`topos-plugin-acceptance/test/host/mcp-describe-approval-wire.test.ts` 加修复前的那次运行）：
标准与严格模式、`ask` 与 `trusted` 服务器四格里，入口的 `describe` **全部弹卡**，卡上的
目标是服务器级匹配器，长期放行候选即整台服务器。原因是审批取的是工具声明的静态副作用
`external`：标准模式下 `external` 一律询问（`approval-policy.ts` 的 `standardSensitive`），
严格模式下非 `read` 一律询问；`mcpBoundaryGuard` 对 describe 的豁免只管 `ask` 那条边界。

两种修法二选一，取前者：

- **副作用按入参取值**（采用）：`ToolSecurityDeclaration` 加可选 `effectOf(input)`，返回
  `undefined` 即沿用 `effect`；管线（唯一把副作用交给审批的地方）取细化后的那一档，
  只读模式的写入拦截同此。没有改 `effect` 字段本身的类型——它还被当作「这件工具最重会做
  什么」的声明读，改成函数会让所有读它的地方都得先求值。`describe` 返回 `read`，于是仍经
  策略裁决（拒绝规则照样生效），只是不再因副作用询问。
- 「这次调用免审批」的通用判定（否决）：它绕开整套策略，拒绝规则与只读模式都管不到它，
  比「如实声明副作用」宽得多。

`call` 不受影响：同一入口的 `call` 在四格里仍各弹一张卡（同一份用例守着）。

### 评估过的方向

1. **tasks 里登记的方向**：「出口裁剪把命中的别名交给入口，入口按命中集合裁索引与 call」。
   本裁决就是它的具体形态——「按白名单实例化的口子」落成 `narrowTo`，调用点放在
   `instantiateExpertTools` 而不是 `expertScoped`：名字匹配本来就只在 `expert/resolve.ts` 一处，
   出口裁剪调它，把命中判定再抄一份到 `expertScoped` 就是第二份白名单实现。
2. **让 core 自己按别名裁执行**（例如把白名单塞进 `ToolContext`，入口执行时查）：描述里的名字
   索引是静态文本，执行期裁不到它；模型会看到一份比它能用的更宽的索引。否决。
3. **MCP 在 `toolFinalizer` 里按专家裁**：终裁器只收工具表、不知道白名单，要知道就得把专家
   配置递进插件钩子——领域无关的 core 为一个插件开专用通道。否决。
4. **白名单写别名时直接拒绝放行入口**：退回「专家手里一件 MCP 工具都没有」，design §2.3 当初
   否决的就是这个。

`narrowTo` 是领域无关的：core 只知道「一件工具代表一组以别名命名的能力，可以只交出其中几件」，
不知道 MCP。

### 包装层的契约

展开原件再改 `execute` 的包装（`@topos/plugin-runtime` 的世代守卫 `guardedTool`、所有者盖章
`materializedTool`）只会拷走原件的 `narrowTo`，收窄出来的那件就绕过了外面那层。两处都改成
把 `narrowTo` 也包上（`wrappedNarrowing`）；`Tool.narrowTo` 的注释写明这条契约。今天 MCP 走
run contribution 的 `attach`，不经这两层，所以这是防守性的修补，不是现网缺陷。

## 不做

- **入口真名会覆盖收窄**：某插件若把入口真名（`mcp_<id>`）列进可选项
  （`optionalExpertToolNames`），它与专家写的别名同进白名单，真名命中记为 `whole`，收窄被
  覆盖、专家拿到整件。今天没有插件这样写；入口真名本来就是「要整台」的写法。
- **按对象登记归属的插件不能经过那两层包装**：`wrappedNarrowing` 返回的是包装后的新对象，
  MCP 那样按工具对象登记归属（`WeakMap<Tool, …>`）的插件，若经 `guardedTool` /
  `materializedTool` 包装，`onNarrowed` 登记的是内层对象，审批边界拿到的是外层对象，认不出。
  今天 MCP 走 run contribution 的 `attach`，不经这两层；将来要经过，得改成按名字或按内层
  身份登记。
- **审批卡上「整个服务」那一档**：凡目标带 `tool` 的 `external-tool` 卡，`candidatesOf` 都给
  一条整服务的长期放行候选。这是用户明示选择的档位，不是收窄被绕过；但收窄运行里弹出的卡
  也会给出它，记在这里。

- `expertScoped` 的 `optionalExpertToolNames` 只认真名（`available` 是工具表名字集合），写别名的
  可选项会被丢掉。今天可选项只来自插件运行贡献、全是真名，没有消费者撞上；不在本次范围。
