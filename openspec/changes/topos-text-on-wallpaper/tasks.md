# 任务

## UX 初稿与 spec（先于实现，单独一个提交）

- [x] 逐档量清楚「哪些文字、在哪些底上、差多少」，壁纸取三种（含**中间调**这一新列）
- [x] 自验 `mix-blend-mode: difference` 的数，写进 `design.md` §4 作为否掉的依据
- [x] 四种治法实渲对照（改前 / 光晕两档参数 / 描边），选定参数
- [x] 出 S1～S4 图（偏暗 / 偏亮 / 中间调且花 / ×3 放大），归档到 `assets/`
- [x] `proposal.md` / `design.md` / `specs/app-shell/spec.md`

## 实现（Red → Green → Refactor → Wire）

- [x] Red：先写失败用例，记下真实输出（8 条里 6 条红，2 条本来就该绿）
- [x] Refactor：壁纸合成链抽成 `test/shared/theme/wallpaper-stack.ts`，测试侧只此一份
- [x] Green：`tokens.css` 加 `--text-halo`（缺省 `none`，壁纸档下是光晕）
- [x] Wire：`layout.module.css` 的 `.main` 与 `.ant-layout-sider` 读 `var(--text-halo)`
- [x] 变异检验 9 条，全部杀死，逐字节还原（`shasum` 核对）

**一处如实说明**：这四个 `[x]` 在「UX 初稿」那个提交里就已经打上了，
而那时实现一行都没写。**git 历史才是先后的证据**（初稿 `70ab6b6d` → 重构 `6b831e3e`
→ 实现 `9c186d18`），勾选状态不是。写在这里而不是悄悄改掉，因为
`control/rules/ux-design-workflow.md` 要求 reviewer 核查的正是这件事。

## 未决问题

- **局部底的绘制成本没有量过**（长转录滚动时每个文本节点两次 `text-shadow`）。
  只在壁纸档付，但这是一笔没量过的账。
- **0.56 及以下那几档改后仍低于 AA**。它们在无壁纸时就低于 AA，账在
  `control/rules/ux-design-principles.md` §1.1；本改动只保证壁纸不再额外扣一笔，
  **不假装解决它**。
- 初稿状态是「待确认」，尚未经用户评审。**「初稿已生成」不等于「用户已确认」。**

## 已知口子

- 内容层里那几个不透明的"井"（输入坞菜单、`select`）会继承这层局部底。
  判定为可接受（`design.md` §6 已知代价 1），没有另立例外清单。
- 暗色档配深壁纸时低档位文字绝对亮度降一档，对比度不降（`design.md` §6 已知代价 2）。
- **对照验收（实机截图）尚未做**：本 change 的图是设计初稿的实渲，不是装上之后的实机截图。
