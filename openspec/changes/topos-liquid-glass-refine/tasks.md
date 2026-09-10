# 任务

## 一、UX 初稿与 spec

- [x] 现状取证：真实 CSS 渲染亮暗两态，确认亮色渐变缺陷（`assets/ux-before-light.png`）
- [x] 现状取证：核算主按钮渐变两端白字对比度（4.13:1 / 4.11:1，低于 AA）
- [x] 设计源：`assets/prototype.html`（挂真实 antd 类名，现状侧引真实 `liquid-glass.css`）
- [x] 设计源：`assets/after.css`（改造只压 token，自证「不动结构」）
- [x] 渲染六屏 + 边缘放大对照 + 合成总图（`assets/render-ux.mjs`）
- [x] 写入 `design.md`：屏幕编号、版本、日期、状态、交互约定、验收映射
- [x] **用户确认**（2026-09-10，三个待定项均原样采纳，见 `design.md` 第六节）
- [x] 补 `specs/app-appearance/spec.md`，内嵌图片并标注版本
- [x] 初稿与 spec **单独成一个提交**（`ae23bbd7`），界面实现在其后

## 二、实现

- [x] Red：`liquid-glass-contract.test.ts` 7 条，落地前 6 条全红（A-6 那条后补）
- [x] Green：改 `packages/topos-app/src/shared/theme/liquid-glass.css` 的 token 层
- [x] Refactor：对比度判定抽到 `test/shared/theme/contrast-support.ts`，
      `primary-button-contrast.test.ts` 改用同一份，消除两处实现
- [x] Wire：四个新 token 全部有消费者——`--glass-canvas-far` 1 处、`--glass-canvas-near` 1 处、
      `--glass-accent` 7 处、`--glass-shade` 2 处，无死 token
- [x] 变异检验：四个变异点各红 1 条（不是笼统全红，断言有区分力），
      逐字节还原后 md5 与基线一致 `a72a16d2b82b48e241801b62c2f17609`

| 变异                           | 结果    |
| ------------------------------ | ------- |
| 强调色换回低对比的品紫（暗色） | 红 1 条 |
| 渐变一端改回硬编码字面量       | 红 1 条 |
| 主按钮改回用背景极光           | 红 1 条 |
| 删掉亮色档的渐变远端           | 红 1 条 |

- [x] 对照初稿逐项验收，实现截图前缀 `implemented-`，与初稿的 `ux-` 区分

### 验收结果

| 编号                 | 结果                                                                     |
| -------------------- | ------------------------------------------------------------------------ |
| A-1 亮色无深色块     | 通过。`implemented-light.png` 与初稿 `ux-after-light.png` **逐字节一致** |
| A-2 暗色层级清楚     | 通过。`implemented-dark.png` 与初稿 **逐字节一致**                       |
| A-3 主按钮对比度     | 通过。测试守住，暗 5.20:1 / 亮 7.28:1                                    |
| A-4 边缘厚度         | 通过。`implemented-edge.png` 与初稿 `ux-edge-after.png` **逐字节一致**   |
| A-5 窄窗口 430px     | 通过，但与初稿有差异，原因见下                                           |
| A-6 降低透明度偏好   | 通过。补了一条测试钉住两档模糊都置 `none`                                |
| A-7 其它风格不受影响 | 通过。全部改动都在 `[data-native-style='liquid-glass']` 作用域内         |

### 实现与初稿的三处偏差

1. **主按钮外阴影**（已改实现对齐初稿）。初稿的 `after.css` 把 `box-shadow` 整条覆盖成
   只剩内高光，而实现最初保留了 `0 8px 24px` 的外发光。用户确认的是初稿那张图，
   因此去掉外发光——它本来也是改造前那版「霓虹」的最后一处残留。
2. **窄窗口降模糊**（保留实现，初稿那两张图是错的）。初稿的 430 图没有体现
   `@media (max-width: 760px)` 的模糊降级，因为 `after.css` 的选择器特异性
   （`:root[data-variant][data-native-style]`，0-3-0）压过了 media query 里的
   `:root[data-native-style]`（0-2-0）。实现侧降级正常生效，是对的。
   顺带把窄屏的 `saturate` 从 130%/138% 收到 118%/126% 与主块对齐——
   主块降了而窄屏没降的话，窄窗口反而比宽窗口更艳。
3. **主按钮 hover 态**（初稿未覆盖，实现按同一强调色延伸）。`after.css` 没有覆盖
   hover 规则，所以初稿里 hover 仍是改造前的渐变；实现改成 `--glass-accent / 0.88`，
   与常态同源。静态截图不含 hover 态，不影响上面的逐字节比对。

## 三、已知口子

- **对比度这条缺陷不只在液态玻璃**。本次只修这一个内置风格；其余四个内置风格
  （清晰 / 纸张 / 墨水 / 石墨）的主按钮对比度**尚未核算**，可能存在同类问题。
  不在本 change 范围内，需要时另立一条。
- **用户自定义主题做不了玻璃**。`origin: 'user'` 的清单只有四个不透明 hex，
  且 `data-native-style` 只在 `origin === 'native'` 时写入。要打通得扩
  `@topos/plugin-app-theme` 的 schema 与落盘格式，是另一个量级的工作。
- **本仓无 CI 门禁**，上述验收全靠本地钩子与人工核对（见 `CLAUDE.md`「已知欠账」）。
