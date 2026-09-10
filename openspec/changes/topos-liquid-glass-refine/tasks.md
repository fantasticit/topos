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
- [x] Wire：五个新 token 全部有消费者，无死 token。**判据用命令而不是记数字**——
      数字会随后续改动失效（第一版记的「accent 7 处」在删掉主按钮外发光之后就不对了）：

      ```bash
              for t in glass-canvas-far glass-canvas-near glass-accent glass-accent-text glass-shade; do
                printf '%s: 定义 %s / 消费 %s\n' "$t" \
                  "$(grep -c -- "--$t:" packages/topos-app/src/shared/theme/liquid-glass.css)" \
                  "$(grep -rc -- "var(--$t)" packages/topos-app/src | awk -F: '{n+=$2} END{print n+0}')"
              done   # 每一行的「消费」都必须 > 0
              ```

- [x] 变异检验：每个变异点都被杀死，且还原后 `git diff --stat` 为空。
      **不记 md5**——第一版记的那个快照值在后续两次改动后就对不上了，
      而一个照着它去核的 reviewer 只会得出「对不上」并推翻整段结论。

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

## 三、独立 review 的修订（推送前强制门禁那一轮）

| 编号                                                                       | 结论                 | 处置                                                                                                                              |
| -------------------------------------------------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **C-1** 暗色档主按钮字色不是白的，改造后 4.23:1 → 3.37:1，**比改造前更差** | **成立，已复现**     | 新增 `--glass-accent-text` 并在同一条规则里接管 `color`；测试不再硬编码字色，改为断言「底与字由同一条规则接管」                   |
| **M-1** 亮色档 + 降低透明度：面板没转不透明、模糊却关了，比不降级更糟      | **成立，已复现**     | 降级块补上亮色选择器（同 0-3-0，靠源序赢）；测试改用仓库自带的 `test/css-cascade.ts` 做真实层叠判定，并补「三档表面 alpha ≥ 0.9」 |
| **M-2** 记录的基线 md5 对不上任何文件                                      | **成立**             | 改成可复现判据（`git diff --stat` 为空），不再记快照值                                                                            |
| **m-1** proposal 状态仍写「待确认」                                        | 成立                 | 已更新                                                                                                                            |
| **m-2** `--glass-accent` 计数记成 7（实际 6）                              | 成立                 | 同 M-2 一样的根因（记录没跟上后续改动），改成命令判据                                                                             |
| **m-4** 「边缘表达厚度」零覆盖，删掉暗边全绿                               | **成立，已复现**     | 补两条测试，删暗边现在红 2 条                                                                                                     |
| **m-5** 对比度只守 token 不守规则，底改成 `accent / 0.3` 零红              | **成立，已复现**     | 断言收紧为精确形式，该变异现在红 1 条                                                                                             |
| **m-6** S-05 / S-06 是错图但只在 tasks 里更正                              | 成立                 | design.md 的图下加了警示块，屏幕表标 ⚠️                                                                                           |
| **m-7** `compare.html` 是孤儿资产                                          | 成立                 | design.md 新增「资产清单」一节逐个说明                                                                                            |
| **m-8** 文本解析脆弱                                                       | 部分成立             | 降级与层叠判定已改用 `css-cascade.ts`；`customProperty` 仍取首个匹配块，见下「已知口子」                                          |
| **m-3** `render-ux.mjs` 提交时未格式化，疑似绕过钩子                       | **成立，但不是绕过** | 见下                                                                                                                              |

### m-3 的解释：钩子为什么没跑

第一笔提交（`ae23bbd7`）时，这个 worktree **还没执行 `pnpm install`**——依赖是在随后写测试、
被 `verify-hook` 拦下时才装的。husky 的 `pre-commit` 找不到 `lint-staged` 便未能生效，
于是那一笔的文件没过格式化门禁。**没有使用 `--no-verify` 或任何等价手段**（第二笔提交的
输出里可以看到完整的 lint-staged 执行记录）。本轮已对 `assets/` 下全部脚本补跑 prettier。

教训记在这里：**新建 worktree 后应先 `pnpm install` 再提交**，否则本地门禁静默失效。

### 一处流程瑕疵

初稿最初在**主检出目录**生成，之后才迁入本 worktree 并在树内重新渲染。这不符合
`rules/git-workflow.md`「禁止在创建 worktree 之前修改文件，再把改动搬过去」。
主检出目录当时未提交任何内容，现已恢复干净。如实记录，不冒充流程干净。

## 四、已知口子

- **对比度这条缺陷不只在液态玻璃**。本次只修这一个内置风格；其余四个内置风格
  （清晰 / 纸张 / 墨水 / 石墨）的主按钮对比度**尚未核算**，可能存在同类问题。
  不在本 change 范围内，需要时另立一条。
- **用户自定义主题做不了玻璃**。`origin: 'user'` 的清单只有四个不透明 hex，
  且 `data-native-style` 只在 `origin === 'native'` 时写入。要打通得扩
  `@topos/plugin-app-theme` 的 schema 与落盘格式，是另一个量级的工作。
- **本仓无 CI 门禁**，上述验收全靠本地钩子与人工核对（见 `CLAUDE.md`「已知欠账」）。
- **`customProperty` 取首个匹配块**（m-8）。`:root[data-native-style='liquid-glass'] {`
  在文件里出现三次（主块、760px 块、reduce 块），现在靠源序取对主块。降级与层叠相关的
  判定已改走 `css-cascade.ts`，剩下这几条读的是主块里的静态值，暂未改造。
- **`contrast-support.ts` 的正则会把带 alpha 的值当成不透明解析**（m-8）。
  `hsl(H S% L% / 0.88)` 会被读成不透明色。当前调用方传的都是不透明值，没踩到，
  但这是个安静的口子。
- **未在真实桌面 app 里跑过**。验收基于还原真实布局与真实 CSS 的原型页，
  以及对 antd 注入规则特异度的实测（`:where(.css-hash).ant-btn` = 0-1-0）。
- **`--glass-accent-text` 两档同值**（都是近白）。若将来某一档的 accent 变浅到白字不达标，
  这个 token 要拆成两档——测试会先红。
