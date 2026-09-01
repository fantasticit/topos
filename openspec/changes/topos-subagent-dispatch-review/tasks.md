# 任务

> 背景与四条裁决见 `proposal.md`。每一条必修都做了变异检验，红了几条记在条目里。

## 1. S1 桌面端「回车 = 同意」

- [x] 1.1 `confirmRequest` 的选项改成 `[暂不执行, 开始执行]`，理由写在函数上
      （桌面 `choices[0]` 就是"随手一个回车"的落点）
- [x] 1.2 `SUBAGENT_DISPATCH_CHOICES` 与 `index.ts` 那两句不实注释改准
- [x] 1.3 用例：`subagent-dispatch-confirm.test.ts`「第一个选项是不同意那个」。
      **断言落在顺序上，不落在标签上**——措辞改了不该红。
      变异（把两个选项换回去）→ **红 1 条**
- [x] 1.4 用例：`topos-app` 的 `composer-answer.test.tsx`「什么都不动直接回车，提交的是
      第一个选项」。这条钉的是上面那条依赖的**前提**：默认高亮 = `choices[0]`。
      变异（`ComposerChoiceCard` 里 `setActive(0)` 改成 `setActive(1)`）→ **红 2 条**
      （新加这条 + 既有的「下键挪选中项」）

## 2. S2 无人值守永久卡死并占死并发预算

- [x] 2.1 `run-driver.ts` 抽出 `askResponderOf`：`submit.preapproval !== undefined` 时返回
      一个**恒回 `unavailable`** 的应答方，其余照旧 park 在 `RequestHub` 上
- [x] 2.2 判据核实：`preapproval` 全仓**只有** `automation/dispatch.ts` 的 `preapprovalOf`
      给（`host.submit` 的第五个形参）。控制面 `submitFrom` 不接这个参数，客户端与队列
      两条路都传不进来（`updateQueued` / `beginQueuedEdit` 还专门拒带它的队列项）。
      **判据准确，没有第二条路带它。**
- [x] 2.3 **这一档不是"子代理专用"**：任何一件要问用户的工具在无人值守下都是同一个死法
      （`skill_install`、桌面外观、MCP 的 elicitation、`ask_user`），因此闸落在那一个 `ask`
      上而不是子代理那一格。逐个包打补丁只会漏掉下一个
- [x] 2.4 用例：`topos-host/test/automation/subagent-dispatch-unattended.test.ts`。走真路径
      `loop → dispatch → host.submit → defaultDriver`，三条断言（这一轮真收尾了 / 一条请求帧
      都没发 / `subagent_start` 的 `isError` 为假）+ **一条负控制**（有人在场时照旧问）。
      变异（拿掉那条无人值守分支）→ **红 1 条**，形态正是死锁本身：30 秒超时

## 3. S3 确认卡带上专家的简介与执行权限

- [x] 3.1 `const resolved = await options.resolveExpert(expert)`，带进 `confirmRequest`。
      **零额外 IO**：同一个按名缓存的解析器
- [x] 3.2 档位翻成那张唯一档位表上的词（`topos-app` 的 `SANDBOX_MODE_LABELS`），字段名取
      表单上的「执行权限」。本包依赖不到界面，与 `plugin-automation` 的 `task-doc.ts`、
      `topos-cli` 的 `automation-format.ts` 同一条纪律：**只能靠几处说同一个词对齐**
- [x] 3.3 `toolNames` **刻意不摆**：一串内部标识（`Read` / `Bash` / …）抛给用户违反
      `rules/user-facing-copy.md` 第一条，而它要回答的问题已由执行权限那一格答完
- [x] 3.4 缺席就说缺席：没有简介说「该专家未提供简介」，档位认不出说「未声明」，
      屏幕上不许出现 `undefined`
- [x] 3.5 用例两条。变异（整段不摆）→ **红 1 条**；变异（把 `resolved.mode` 原样抛给用户）
      → **红 2 条**

## 4. S5 「问排在所有入参校验之后」

- [x] 4.1 顺序不动（`dispatchRefusal` 仍在 `retryProblem` 之后），补一条用例钉住它：
      `retry_of` 指着一条不存在的记录时**一次都不打扰用户**。
      变异（把提问提到重发判定之前）→ **红 1 条**

## 5. 只改注释，不改行为

- [x] 5.1 `tools.ts` 的 `SUBAGENT_DISPATCH_CHOICES`：改成如实的说法（转出是给用例用的，
      界面把 id 原样回递、产线零引用）
- [x] 5.2 `suite.ts` 递 `signal` 那段：如实写明**它今天一次都没被兑现**——两个组合根的
      应答方都只接 `request`、丢掉 `context.signal`；桌面靠 `dropSession` 兑现中止
- [x] 5.3 `reasonOfAnswer`：把 `choiceIds` 那个缺口顺手守住并写明边界。
      变异（拿掉守卫）→ **红 1 条**

## 已知口子

> 下面两条**这一轮没修**，都核实过、不是推测。

- **命令行上「输入 1 回车」会被判成拒绝、且理由是 `"1"`。** 这道题带 `allowCustom: true`，
  那时选项要写成 `:1` 才算选中，而用户最自然的写法是 `1`——它掉进自由文本分支 → 没有
  `choiceId` → 判成不同意 → `"1"` 被当作理由原样回给模型，模型于是照着一个数字去改写
  任务说明。**同一个终端里两道闸按法还不一样**：`skill_install` 不带 `allowCustom`，
  提示是「按序号选择」。要么让自由文本分支识别纯序号，要么让两道闸的按法一致。

- **命令行那侧的接线没有真用例。** 现有的 `topos-cli/test/commands/subagent-dispatch-confirm.test.ts`
  断言的是「非交互下照常派」，而**把 `runtime-capabilities.ts` → `pluginWiringOf` 那条
  `ask` 整个拆掉，它同样绿**——非交互模式下不接线与接了线回 `unavailable` 的结果一模一样。
  真正走通「组合根 → 工具 → 应答通道 → 模型历史」的只有桌面那条
  （`topos-host/test/subagent-dispatch-confirm-wire.test.ts`）。补它要给命令行那侧造一个
  **会作答**的 `onPrompt`。

### 这一轮顺带看见、同样没修的

- **`skill_install` 的确认卡有一模一样的 S1 问题。** `SKILL_INSTALL_CHOICES = { yes: 'install',
no: 'reject' }`，而 `install-tool.ts` 把同意排在 `choices[0]`，注释上也写着那句同样不成立的
  「没有默认项——回车不该等于同意」。桌面上一个回车就把技能装了。**没有并进这一轮**：那是
  另一个包、另一次改动的欠账，且要改的不止顺序（那句注释在两个包里各有一份）。

- **无人值守下的 `permission` 通道仍然会永久挂起。** 2.1 那道闸只管 `ask`；边界拦截走的是
  `AgentConfig.permission`，它在 `run-driver.ts` 里照旧 `parkPermission`。定时任务那份预批准
  的 `allowedViolations` 恒为空表（`preapprovalOf`：没有任何地方让用户选它），因此任何一次
  边界穿越都会走到那条 park 上——死法与 S2 一字不差。**没有并进这一轮**：`ask` 那一档
  "问不到人就当没有通道"有明确的降级语义，而审批那一档的降级是"拒绝还是放行"，
  那是一次真正的安全裁决，不该顺手做掉。
