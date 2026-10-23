# 任务

## 1. core：注册面扩面

- [x] 1.1 `KernelPluginRegistry` 加四个方法（`addPromptDirectory` / `addModelVisibleEvent` /
      `addRunInterceptor` / `addSlashCommand`）。**不加 `addWorkExecutor`**（会造包环，
      理由见 proposal）
- [x] 1.2 注册面**内部仍调那两张全局表**（不自攒数组），并代管全部 `Disposer`，
      导出一个按插件 id 整体摘除的句柄
- [x] 1.3 用例：`plugin/loader.ts` 的 `reportUndeclared` 对账**仍然出声**
      （注册了未声明的 events / interceptors 要报 `PLUGIN_UNDECLARED`）
- [x] 1.4 改掉 `composition/kernel-plugins.ts:53-63` 那段与 SKILL.md 矛盾的过时注释

## 2. 提示词节：四条失败路径

- [x] 2.1 为每个插件 id 合成标志 `plugin.<把 id 里非 [A-Za-z0-9_] 的字符换成 _>`；
      两个组合根各并入 `promptContext.flags` 一次。**不是 `plugin:<id>`**——
      `FLAG_CONDITION` 不认冒号也不认连字符，那个写法对任何真实插件 id 都会
      `INVALID_CONDITION`（design §5）
- [x] 2.1a 两个插件的 id 净化后撞车：**两边的提示词节都不装**，并说清是哪两个；
      有用例钉住（`acme-thing` 与 `acme_thing`）
- [x] 2.2 `prompts` 栏认 `when`，且 `when` **只许引用本插件那个合成标志**，引用别的即拒
- [x] 2.3 `addPromptDirectory` 在注册那一刻验路径（今天目录读不动会让**每次开工作区**抛，
      且错误里没有插件 id）
- [x] 2.4 插件节 id 强制带 `<插件 id>.` 前缀，不带即拒（今天撞 `safety` 会让谁先注册谁活）
- [x] 2.5 `addPromptDirectory` **自己判来源**（`MISSING_SECTION_ORIGIN` 复用不到：
      `createPromptRegistry().register` 的 origin 参数默认落回 `CORE_ORIGIN`、不抛）
- [ ] 2.6 第二轮批准的插件：提示词节对已开工作区不生效，**在插件页明说**，不假装生效
      —— **只做完了一半**：宿主算得出也说得出（`kernelPluginPromptDeferralsOf` +
      `PLUGIN_PROMPT_DEFERRED` 留痕），但它今天唯一的消费者是留痕通道；要摆到插件页
      那张卡片上还要动 `topos-host/src/kernel-trust.ts` 的 `KernelPluginRow`。
      **按本仓规矩这不算 Wire 完成**——用户看不见的那句话等于没说

## 3. 拦截器 order 区间

- [x] 3.1 插件拦截器划区间（`>= 100`），越界即拒
- [x] 3.2 确认卡的 `interceptors` 栏念出 id **与相对位置**

## 4. 投影器约束：用 `fabricatedStrings`，注册时强制

- [x] 4.1 `addModelVisibleEvent` 包一层：调完投影器当场跑 `fabricatedStrings`，
      非空则**按"投影器不在场"处理**（跳过）并经 `config.events` 出声
- [x] 4.2 用例：投影器凭空拼一段事件里没有的字符串 → 该次投影被跳过 + 有一条 notice
- [x] 4.3 **变异检验**：把 4.1 那层去掉 → 4.2 必须红
- [x] 4.4 用例：投影器**选段或加标题**同样被判为拼接
      （这是本文档早先写错的地方，要有用例钉住正确语义）

## 5. core：命令声明

- [x] 5.1 新增 `plugin/commands.ts`：`PluginCommand` + `CommandAction` 闭集两条
- [x] 5.2 `{args}` 展开；空参数、超长参数的行为定死并有用例
- [x] 5.3 重名裁决三条：内置不可覆盖、两插件撞名两个都不装、**与技能撞名则命令不装**

## 6. 清单栏位

- [x] 6.1 `KERNEL_REGISTER_KEYS` 五栏 → 七栏（`prompts` / `commands`）
- [x] 6.2 「全空即拒」按新表算（`manifest.ts:197` 的 `Record<KernelRegisterKey,…>` 骨架
      已经让漏改判定变成编译错误，确认这条仍成立即可）
- [x] 6.3 授信确认卡：`prompts` 栏念 id + **相对位置** + `when`；**不念裸数字**

## 7. 生产者：这批 API 不能只有定义没有调用者

> 本仓招牌病（契约只有一侧）已经出现过五次。加四个方法而不给它们真实调用者，
> 就是第六次——而这份 proposal 自己诊断的正是这个病。

- [x] 7.1 `create-topos-plugin/SKILL.md` 的示例插件**真的用上新增的四个方法**；
      连同第 93 行「只有这两个方法」一起改
- [x] 7.2 端到端冒烟：往临时 `TOPOS_HOME/plugins/` 落一个真的 `.mjs`，走完整加载链
      （读清单 → 摘要 → 授信 → 动态导入 → `activate`），断言六类各自生效
- [x] 7.3 同一条冒烟的后半段：禁用该插件，断言六类**整体退场**（design §7 那一节今天
      没有任何东西守着）

## 8. 两个宿主接上同一张命令表

- [x] 8.1 命令行：**删掉三处默认参数**（`commands.ts:81`、`loop.ts:128`、`loop.ts:133`），
      命令表放进 `SlashContext`，漏接变编译错误
- [x] 8.2 `resolveInput` 把 `send` 直接展开成 `plain` 输入（`SlashOutcome` 不必改）；
      `insert` 加一支由界面层处理
- [x] 8.3 既有用例 `commands.test.ts:87/92` 调的是无参版，合表后必须改成喂合成表，
      否则它们照绿而产线已错
- [x] 8.4 「匹配不上的斜杠输入仍按普通输入发出去」——这条既有铁律的用例别在合表时丢掉
- [x] 8.5 桌面端：新增一类 `SlashPickKind`、`SECTIONS` 一格、`SlashPickEffect` 一支，
      并在**提交路径上新造"拦下命令"通道**（今天 app 提交路径不调 `resolveSlash`）
- [x] 8.6 桌面端历史渲染**与当时的命令表无关**：历史按"未注册即技能"渲染，
      只在输入时查合成表（否则同一条历史在装/不装插件时渲染成两样）

## 9. 文档与措辞

- [x] 9.1 根 `README.md`「写一个插件」一节同步
- [x] 9.2 本轮新增的用户可见字串按 `control/rules/user-facing-copy.md` 逐条过一遍；
      特别是重名冲突那句提示——原文写的「在**插件页**说清」应为「『插件』页的『插件』页签」

## 已知口子

- **`registers` 声明与实际行为对不对得上，运行时仍然算不出来。** 本轮不改变这一点，
  它是"念给用户听"的，不是沙箱。第三方插件与 core 同进程同信任级，这条从一开始就成立。
- **拦截器的注入不写日志。** 一个第三方拦截器改写进模型的每一条消息，而它自己不留痕
  ——这是全开放的既定代价。投影器那一侧有 §4 的强制兜着，拦截器这一侧**没有**。
  若日后要补，补法是给拦截器加一条强制的"我改了什么"的事实记录。
- **工作项执行体这一类没开。** 要开，正确形状是宿主把 `@topos/plugin-work` 的执行体
  注册表递进插件注册面，那是另一份 change。
- **移除贡献过模型可见事件的插件会改变历史会话的重放结果**（正文仍在日志里，但不再进
  模型历史）。插件页要说清，本轮不做自动迁移。
- **`@scope/name` 的净化会撞车，而撞车面比一步净化时更宽**：`@acme/thing`、`acme-thing`、
  `acme_thing`、`_acme_thing` 落到同一个标志。处置已定（撞车的几个插件提示词节都不装、
  并说清是哪几个，落在两个组合根），但撞车本身**没有更好的解法**——映射必须可预测，
  因为插件作者要亲手把标志写进自己的 `when:`。
- **桌面端的插件提示词目录是"这一刻装好了多少就带多少"**：客户端进门第一件事
  `workspace.list` 会把每个工作区都开一遍，而那发生在插件装配之前。已开的那些拿不到
  三方目录，只能靠 2.6 那句话告知 + 重启。这不是缺陷兜底，是这个宿主的时序事实。
- **`desktop-theme-wire.test.ts` 有一条已知 flaky**（`test/support.ts` 的 `seed` 注释里
  逐字点名：跨用例的 desktop 信封广播串味）。本轮没碰那个文件，也没有修它——
  它在全仓并行跑里偶发，单跑该包稳定绿。
