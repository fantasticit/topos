# MCP 白名单映射回收进插件

## 越界点

`topos-mcp-alias-narrow` 与它之前的 2.3 节实现（#244 / #254）为「一台 MCP 服务器折成一件入口
工具」在平台里加了这些东西，全仓**只有** `@topos/plugin-mcp` 的 `gateway.ts` 一个消费者：

| 位置                                 | 加了什么                                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `@topos/core` `tools/types.ts`       | `Tool.whitelistAliases`、`Tool.narrowTo`                                                               |
| `@topos/core` `expert/resolve.ts`    | `instantiateExpertTools` 认别名、记命中、调 `narrowTo`；`WhitelistAddressable`；`whitelistToolNamesOf` |
| `@topos/core` `composition/tools.ts` | `knownToolNames()` 并入各工具的别名                                                                    |
| `@topos/plugin-runtime`              | `generation-invocation-guards.ts` / `agent-materialization.ts` 的 `wrappedNarrowing`                   |

形状是照「入口 + 一组以内部名命名的成员」裁出来的：core 要知道「一件工具代表一组别名能力，
可以只交出其中几件」，而这件事零插件时不成立。独立审计判为 C 倾向 B（为插件而加），按
「插件不得反向侵入平台」（`topos-unified-plugin-boundary` 的零侵入定义）回收。

## 新结构

### 平台留下的口子

1. **`ToolExtensionContext.expertToolNames(): readonly string[] | undefined`**——本次运行生效的专家
   白名单（`config.expert.toolNames`），没有白名单即 `undefined`。名字是解析之后的那份：通配已按
   解析时认得的名字展开，命令工具拼法已换成注册名，不含 `optionalExpertToolNames`。
   这是零插件时也成立的运行事实（「这次运行的专家允许哪些工具」），判据表上补了一行。
   为让工具面读得到它，`ToolSuiteConfig` 声明了 `expert.toolNames` 那一半（`AgentConfig.expert`
   本来就是同一个字段，类型兼容，不是新数据）。

2. **`ToolSuiteConfig.expertWhitelistVocabulary` + `expertWhitelistNamesOf(tools, config)`**——扩展声明
   的「专家白名单里可以写、但不是工具名」的名字。**只进白名单校验与通配展开**，出口裁剪不认它：
   `instantiateExpertTools` 回到只按工具名挑（与 #244 之前逐字相同）。校验方（`knownToolNames()`、
   子代理 `runtime.ts`、成员 `member.ts`）由 `expertWhitelistNamesOf` 取名字表。

   **这一条是需要裁决的一项**：今天它只有 MCP 一个消费者，按「已有两个相互独立的真实生产消费者」
   那条判据不够格；能主张它的只有「白名单校验认哪些名字」本来是平台职责、而这是那项职责的
   扩展点。core 不知道这些名字落到哪件工具上、不知道收窄——只知道「校验时多认这几个名字」。
   第二消费者的可能形态：任何把一族能力收在一件工具后面的扩展（例如按名调用的技能、将来的
   聚合型连接器）都会撞上同一个问题——专家配置想写那族能力各自的名字。今天没有。

   为什么没找到零平台改动的办法（逐个评估过）：
   - **校验放宽到某个命名前缀**：core 就得认识 `mcp__` 这个约定。否决。
   - **子代理 / 团队去读 MCP 的配置口袋**：插件间横向耦合（subagent → mcp），方向更糟。否决。
   - **工具表里先放 eager 的各件、终裁时折成入口**：终裁只收工具表、不知白名单，折出来的入口
     又会被按名字的出口裁剪剪掉；要补就得改 `ToolFinalizer` 签名。否决。
   - **校验保持严格，要求专家写入口名 `mcp_<id>`**：专家配置是可移植数据，写的是远程工具名；
     而且会丢掉「写一件只给一件」。否决。
   - **词表挂在工具对象上**：那就是 `whitelistAliases` 换个名字。否决。

### 插件自己做的事

- **收窄**：`toolExtension` 读 `expertToolNames()`，按需加载的服务器经 `mcpGatewayScope` 决定交出
  整件、收窄后的入口（`narrowedMcpGateway`，成员表派生索引 / `describe` / `call` / 审批目标）或不交；
  冲突与隔离照整台服务器算，与白名单无关。收窄出来的新对象当场登记归属（审批档位、服务器、
  是不是入口）；终裁对账改为按归属认这台服务器的工具（收窄出来的入口不是 `server.tools` 里那个
  对象）；隔离时连同收窄出来的入口一起注销。
- **过出口**：入口名经已有的 `optionalExpertToolNames` 过出口裁剪——入口交不交、交哪几件已在贡献时
  按白名单定好。
- **校验**：`expertWhitelistVocabulary` 声明按需加载服务器各件工具的内部名（运行时现算，隔离掉的
  服务器不在内）。
- 三项由 `McpToolIntegration.configure(base)` 一次并进运行配置，运行附件（`run.ts`）与验收用例走同一个。
- 派生运行（子代理、成员）随 `...base` 拿到同一批贡献与配置，工具贡献在派生运行里读到的是**派生
  运行自己的**白名单。

## 行为不变的证据

`topos-mcp-alias-narrow` 那张表逐行对应的用例（语义断言未放宽，只换了驱动入口）：

| 白名单写了什么               | 拿到什么           | 守着它的用例                                                               |
| ---------------------------- | ------------------ | -------------------------------------------------------------------------- |
| 入口真名                     | 原件               | `plugin-mcp` `gateway-narrow`「写全部、写入口真名或没有白名单」            |
| 全部内部名 / 通配            | 原件               | 同上；通配展开见验收 `mcp-derived-runtime-wire` 的校验段                   |
| 一部分内部名                 | 只承载那几件的入口 | `gateway-narrow`「写一件」「每次运行各按自己的白名单」；验收派生运行       |
| 一件没写                     | 拿不到             | `gateway-narrow`「一件都没写」；core `expert-whitelist-vocabulary`         |
| 写了内部名的专家过未注册校验 | 通过；词表外照样报 | 验收 `mcp-derived-runtime-wire` 校验段；core `expert-whitelist-vocabulary` |

审批卡写远程工具真名、被裁掉的名字不进审批（`precheck`）、`describe` 按只读审批（`effectOf`）：
验收 `mcp-derived-runtime-wire`「MCP 收窄入口经真实审批闸门」与 `mcp-describe-approval-wire` 原样通过。

变异检验（改坏 → 跑 → 逐字节还原）：

| 改坏                                      | 红                                               |
| ----------------------------------------- | ------------------------------------------------ |
| 插件不收窄（`scopedTools` 一律交原件）    | `plugin-mcp` 4 条（`gateway-narrow`）+ 验收 2 条 |
| core `expertToolNames` 恒返回 `undefined` | 验收 2 条（派生运行收窄、审批闸门）+ core 2 条   |
| `configure` 不声明词表                    | 验收 1 条（`ExpertError`：声明了未注册的工具）   |
| `configure` 不把入口名放进可选工具        | 验收 2 条（派生运行拿不到入口）                  |

## 与旧实现不同之处

- **入口在工具表里的位置**：可选工具排在白名单之后（`expertScoped` 原有规则），所以收窄运行里入口
  排在专家声明的工具后面，而不是第一个内部名出现的位置。只影响呈现顺序。
- **旧「不做」里两条随之消失**：入口真名进可选项不再覆盖收窄（可选项不参与收窄判定）；包装层
  （世代守卫、所有者盖章）不再需要包收窄口子——收窄发生在插件贡献内部、包装之前。
- `optionalExpertToolNames` 里的入口名在附件时一次算定；运行中被隔离的服务器名字留在表里，
  但它的入口已不在工具表，出口裁剪挑不到它，无副作用。

## 保留、待第二消费者

`Tool.precheck` 与 `ToolSecurityDeclaration.effectOf` 留在 core：它们是审批管线的通用词汇
（「必然失败的调用不进审批」「按入参细化副作用」），零插件时语义也成立，但今天唯一的生产消费者
仍是 MCP 入口。记在这里，等第二个消费者出现时复核。
