# 切片 C 界面两项 UX 初稿 v1（C4-1 用量上限可读失败 · C3-A 额度显示补齐）

- 日期：2026-12-04。状态：**初稿，待用户批准**。没有任何一项已获批准。
- 代码基线（只读）：`topos-worktrees/local-engines-c` @ `2b6c832ff`（分支 `feat/local-engines-c`）。未改仓库、未提交。
- 文字：同目录 `copy.md`（N09、N11–N13、L1–L2，含推荐与时间格式规则）。
- 出图：`png/`，12 张 = 3 屏 × {亮色宽窗 1280、暗色宽窗 1280、亮色窄窗 720、亮色窄窗 720 去标注}。文件名 `c-<屏>-v1-<变体>.png`。
  「去标注」版把编号小标签藏掉，用来核对产品真实宽度——带标签的图里 OpenAI 被省略成「Ope…」是**标签把组头撑宽造成的假象**，去标注版无省略。
- **没有减少动态效果版**：两项都没有动效（额度条是静态的，`source-quota.module.css` 已注明；恢复行 `GrantRecoveryRow` 无入场动画，本稿也不加）。按 `ux-design-principles.md` §3 无运动即无需降级版。
- 源：`src/draft.html`（直接 `<link>` 引真实 `packages/topos-app/src/shared/theme/tokens.css`）、`src/draft.css`（**零颜色字面量**，已 grep `#hex / rgb( / hsl(数字 / 颜色名` 核对为 0）、`src/draft.js`（C3 判据→展示只有一张表 `QUOTA_VIEW`，C4 文字只有一张表 `LIMIT_VIEW`）、`src/brand.js`（品牌图标，取自切片 B 初稿）、`src/render.cjs`（本机 Chrome + playwright-core 1.65.2，串行；等字体与两帧，不用固定 sleep；查 token 解析、页面与组件横向溢出、页面脚本错误，12 张 0 条）。重渲：`node src/render.cjs [c3-states,c3-menu,c4-limit]`。
- 图上紫色虚线框与小标签是**设计标注**，不是产品样式。
- 版式数值抄自真实组件 CSS：`composer-model.module.css`、`source-quota.module.css`、`external-grant.module.css`、`app-transcript.module.css`。不是挂真实组件的夹具。
- 未跑 `impeccable`（切片 B 时它在本机超时，且仓库无 `PRODUCT.md` / `DESIGN.md`）；依据直接取 `control/rules/ux-design-principles.md`。

## 0. 查代码时发现的、会改变方案形状的事实

1. **「现在显示原始错误（可能是 JSON）」在桌面端界面上并不成立，至少不是那条路径。**
   插件 `settleTurn`（`bound-session.ts:277`）经 `setPhase(idle, { error })` 把错误串送进会话状态信封的 `reason`；
   `client-envelope.ts:305` 解析了 `reason`，但 `live-state.ts:409-440` 只用它判 `runOutcome`，`UiSession` 里**没有存这一格，界面没有任何地方渲染它**。
   轮次失败在界面上真正出现的是三处：
   - 转录：宿主 `closeClaimTurn`（`plugin-session-turn.ts:40`）写的 `run.finished { status: 'error' }` **不带 error 对象**，于是 `notice-fields.ts:runFinishedFields` 回落成平台通用句「运行以失败结束。」（红色块）；
   - 转录：**程序自己作为回复发出的文字**。Claude 的 `assistant` 消息文本照常作为回答正文推送（`claude-events.ts:138`），若 Claude Code 在额度用尽时发一条合成回复（SDK 的 `SDKAssistantMessageError` 有 `rate_limit` 一类），这段英文原文就会成为「回复」。**这一点没有录制证据**（`research/recordings/` 无上限场景），图里那句是样本；
   - 输入框：平台的「恢复上次指令」（`RestoreFailedPrompt`），以及失败的系统通知「任务失败」（窗口不在前台时）。
     所以 C4-1 要改的不是「错误串的措辞」，而是**加一处说明为什么 + 何时恢复 + 下一步**，并**不再把程序的限额原文当回复显示**。
2. **恢复行是唯一能放动作按钮的位置。** 转录失败块是平台 antd Alert，插件给不了按钮；而「选择其他模型」已经是恢复行上的动作（`ENGINE_ACTION_LABELS['choose-model']`）。恢复行按「所选模型对应的引擎」挂在输入框底部，正好是「下一句还会撞上限」的那个位置。整件事可以**只改插件**：新增一个恢复展示态 + 插件自己的数据里记一条「该引擎账号受限至 T」。
3. **stale 的判据现在有三处**，其中「重置时刻已过」重复了三遍：
   - 平台 `topos-ui/.../model/source-quota.ts:effectiveQuota`：`now >= resetsAt` → stale；
   - 插件 `quota/codex-quota.ts:233`：`failed || detached || expired` → stale；
   - 插件 `quota/claude-quota.ts:169`：`failed || expired` → stale。
4. **切片 B 初稿的整页截图很可能被截断了。** `tokens.css:811-816` 给 `html, body, #root` 设了 `height: 100%; overflow: hidden`（应用外壳用），`fullPage` 截图因此只拿到 900px 视口：`ux-b/` 下抽查三张（含 12 种状态的 `b-s1-states`）高度都正好 1800px（2×900）。本稿在 `draft.css` 放开了这一条；B 的图需要另行核对是否缺了下半屏。

## 1. 每屏目的

| 屏          | 文件                   | 目的                                                                                                                                                 |
| ----------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| C3-A · 总表 | `c-c3-states-v1-*.png` | 把判据的全部输出（available 有/无重置时刻、unavailable、stale、not-subscription、无快照）逐格摆出「现状 vs 新」。窄窗版改为上下排。                  |
| C3-A · 菜单 | `c-c3-menu-v1-*.png`   | 真实位置：输入框模型触发器向上展开的模型菜单，两个来源组头同时出现两种状态（OpenAI 订阅 64%·3 天后重置；Anthropic 用 API 密钥登录）。                |
| C4-1        | `c-c4-limit-v1-*.png`  | 同一屏三段：① 现状（按代码推断）；② 新·有重置时刻（Claude Code，今天 15:00）；③ 新·无重置时刻（Codex）。画的是转录末尾 + 输入框 + 恢复行的真实位置。 |

## 2. 状态判据

### C3（唯一判据位置：平台 `effectiveQuota`，推荐）

组头右侧那一格只读一个值：`effectiveQuota(snapshot, now).state`，穷举映射（`draft.js` 的 `QUOTA_VIEW`，实现时对应 `SourceQuotaMeter` 里一张以 `SourceQuotaState` 为键的表，类型上穷举）：

| 判据输出                    | 显示                                      |
| --------------------------- | ----------------------------------------- |
| `available` 且有 `resetsAt` | 周额度剩余 X% · {duration}后重置 + 额度条 |
| `available` 且无 `resetsAt` | 周额度剩余 X% + 额度条（与现状相同）      |
| `unavailable`               | 暂时无法读取额度（N11）                   |
| `stale`                     | 额度尚未更新（N12），不显示旧百分比       |
| `not-subscription`          | 当前登录方式不提供订阅额度（N13）         |
| 无快照（插件未交）          | 什么都不摆（与现状相同）                  |

**推荐的唯一判据划分**：两类失效各由一处判定，最终状态只在 `effectiveQuota` 一处合成。

- **「重置时刻已过」只在平台判**（`effectiveQuota`）：它是按定义成立、与提供方无关的规则，契约 `source-quota.ts` 文件头已经写明「平台在渲染时只再补一条『重置时刻已过』」，而且只有渲染时刻才知道菜单开了多久。
- **插件删掉自己的 `expired` 分支**（`codex-quota.ts:233`、`claude-quota.ts:169`），只报它能证明、平台不知道的失效：读取失败但还留着旧值、Codex 宿主断开（`detached`）。
- 这样每条规则只有一个出处；插件报回 available + 过期的 resetsAt 时由平台转成 stale，结果与今天一致。

不推荐反过来（全交插件）：平台那一条是契约写明的通用机制，别的提供方也靠它兜底。

### C4-1（判据在插件，恢复行一张表）

- **识别**只认结构化字段，不用正则兜底：Claude `rate_limit_event` 的 `status` 为拒绝 / 消息级 `error` 为 `rate_limit`；Codex `codexErrorInfo` 为 `usageLimitExceeded`。`rateLimitExceeded`（瞬时限流）**不算**用量上限。
- 重置时刻取结构化值：Claude `rate_limit_info.resetsAt`（单位**未经证实**，`verification.md` V07 已点名需实测）；Codex 错误里没有时刻时取同一账号额度快照的 `resetsAt`；都没有 → 无时刻变体 L2。
- **恢复行出现**：所选模型属于「受限至 T」的那个引擎账号，且 `now < T`（无时刻时：尚未出现恢复证据）。
- **恢复行消失**（任一）：`now ≥ T`；额度重读为有效且剩余 > 0；该账号下一轮成功。换成别的模型时不显示（它只说「当前所选模型」）；换回来且仍受限则再出现。
- 不禁用发送（上限可能提前恢复；用户有权再试），不摆「尚未发送任务」标记（那一枚说的是草稿未发，这里不成立）。
- 恢复行出现时不抢焦点，`role="status"`、`aria-live="polite"` 沿用 `GrantRecoveryRow`。
- 状态不只靠颜色：警示图形 + 文字本身；底色与图形沿用恢复态的琥珀色。

## 3. 与现状的差异

**C3-A**

- available：在「周额度剩余 X%」后同一行追加「· {duration}后重置」（有重置时刻时）。其余不变。
- unavailable / stale / not-subscription：从「什么都不摆」变为一句短语，占同一个槽位、同字号同色，不画条。
- 无快照：不变。
- 代码面：平台 `SourceQuotaMeter.tsx` + `source-quota.ts`（文字与 duration 格式化）；插件删两处 `expired`。契约不动。

**C4-1**

- 输入框底部新增恢复行的一个展示态（说明 L1/L2 + 「选择其他模型」）。
- 程序的限额原文**不再作为回复正文**显示（被识别为用量上限时由插件吞掉，原始事件照旧落盘）。
- 转录里平台的「运行以失败结束。」、输入框的「恢复上次指令」、系统通知「任务失败」都不变。
- 「同一内容只出现一次」：说明只在恢复行一处；转录里不重复写这句话。理由：转录是永久记录，「预计今天 15:00 恢复」一过就成了错话；恢复行到点自动消失。
- 代码面：只改插件（分类、受限记录、恢复行展示态）；平台零改动。

## 4. 文字批准状态的矛盾（如实列出）

`openspec/changes/meyli-session-engines/approval.md`：

- S05 表内 Q01、N07–N13 的「状态」列一律写「待批」；
- 但第 187 行「用户审批结果（2026-12-01）」写明「批准：……S05 订阅额度（Q01、Q02、N07–N13）」，而 Q02 在表内又标「已移除（2026-12-02 用户）」——审批记录早于移除，表没有随审批回填。
- 现状代码把 N07 当已批（`source-quota.ts` 注释「文字逐字取自已批准的 N07」）。

按记录，N09、N11–N13 原案**已批**；本稿对 N11、N13 提了改动建议（见 copy.md），**改动部分需要重新批准**；N09、N12 推荐原案不改。

## 5. 待用户拍板（均给了推荐）

1. **C4-1 说明放在哪**：推荐**只放输入框恢复行**（带动作、到点自动消失、插件内完成）；备选是转录失败块也写一句（需要平台让收场时带一段插件给的说明，平台改动，且记录里的恢复时刻会过时）。
2. **stale 判据位置**：推荐「重置时刻已过」只在平台 `effectiveQuota` 判，插件删掉自己的两处 `expired`。
3. **文字**：N11 改为「暂时无法读取额度」、N13 改为「当前登录方式不提供订阅额度」、L1 加「恢复前可选择其他模型。」——三处是否接受（否则用原案）。L2、N09、N12 用原案。

## 6. 未验证 / 风险

- Claude Code 在额度用尽时到底发不发一条合成回复、原文长什么样，未录制；图中英文句是样本。Codex 的 `usageLimitExceeded` 只有协议 schema 证据。
- Claude `rate_limit_info.resetsAt` 的单位未证实（秒 / 毫秒 / ISO），时间格式规则依赖它。
- 5 小时窗口用尽而周额度仍有余时，恢复行说「已达上限、预计 X 恢复」，而菜单组头仍显示「周额度剩余 40%」——两者不矛盾但可能让人困惑（这是 C3-B 要解决的，本稿不处理）。
- 这是 HTML 初稿，不是真实组件夹具，更不是真机截图。
