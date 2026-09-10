# 任务

## 一、UX 初稿与 spec

- [x] 现状取证：真实 CSS 渲染亮暗两态，确认亮色渐变缺陷（`assets/ux-before-light.png`）
- [x] 现状取证：核算主按钮渐变两端白字对比度（4.13:1 / 4.11:1，低于 AA）
- [x] 设计源：`assets/prototype.html`（挂真实 antd 类名，现状侧引真实 `liquid-glass.css`）
- [x] 设计源：`assets/after.css`（改造只压 token，自证「不动结构」）
- [x] 渲染六屏 + 边缘放大对照 + 合成总图（`assets/render-ux.mjs`）
- [x] 写入 `design.md`：屏幕编号、版本、日期、状态、交互约定、验收映射
- [ ] **等待用户确认**（`design.md` 第六节三个问题）——未确认前不得进入实现
- [ ] 确认后补 `specs/*/spec.md`，内嵌图片并标注版本
- [ ] 初稿与 spec **单独成一个提交**，界面实现在其后（`rules/ux-design-workflow.md`）

## 二、实现（确认后才开始）

- [ ] Red：为四条改造各写一条可失败的判据
- [ ] Green：改 `packages/topos-app/src/shared/theme/liquid-glass.css` 的 token 层
- [ ] Refactor
- [ ] Wire：确认新 token 都有消费者，无死 token（现状 13 个 glass token 全部有消费者，
      新增的 `--glass-canvas-far` / `--glass-canvas-near` / `--glass-accent` / `--glass-shade`
      必须同样成立）
- [ ] 变异检验：改坏一处实现 → 跑用例 → 记录红了几条 → 逐字节还原
- [ ] 对照初稿逐项验收（A-1 … A-7），记录偏差与原因
- [ ] 实现截图标「实现验收」，与初稿的「设计」区分

## 三、已知口子

- **对比度这条缺陷不只在液态玻璃**。本次只修这一个内置风格；其余四个内置风格
  （清晰 / 纸张 / 墨水 / 石墨）的主按钮对比度**尚未核算**，可能存在同类问题。
  不在本 change 范围内，需要时另立一条。
- **用户自定义主题做不了玻璃**。`origin: 'user'` 的清单只有四个不透明 hex，
  且 `data-native-style` 只在 `origin === 'native'` 时写入。要打通得扩
  `@topos/plugin-app-theme` 的 schema 与落盘格式，是另一个量级的工作。
- **本仓无 CI 门禁**，上述验收全靠本地钩子与人工核对（见 `CLAUDE.md`「已知欠账」）。
