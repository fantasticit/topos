# 任务

规模估计按「一个实现代理的工作量」计：S ≈ 半天以内，M ≈ 一天，L ≈ 两天以上。
合计约 **8–11 个工作日**（不含按需下载 (c)）。

## 0. 裁决（实现前）

- [x] 0.1 design §十 五个点逐条裁决，结论写回 design.md（§十「裁决」小节；实施偏差见 §十一）

## 1. Spike（结论回填 design §九；不达标就改 design 再往下）

- [x] 1.1 S1 探测与版本：路径表已定；最低版本经评审改为 TDF 仍在维护的最老主线 26.2；`soffice.com` 等待行为**待真机验证**；注册表一档推迟（S）
- [x] 1.2 S2 光栅化库选型：`@hyzyla/pdfium@2.1.13`，已实测（M）
- [ ] 1.3 S3 受限执行：策略据代码核实；四个后端下真转换与外链触网**待真机验证**（M，需要三平台机器）
- [x] 1.4 S4 缺字体表现：裁为第一版不提示；实际表现**待真机验证**（S）

## 2. 共享库 `@topos/document-render`（L）

- [x] 2.1 建包（package.json / tsconfig / vitest / eslint，照 `@topos/doctor`）
- [x] 2.2 `locateSoffice`：五档探测 + 优先级 + 显式配置无效不回退 + 短 TTL 缓存（Red → Green）
- [x] 2.3 `createSofficePdfConverter`：作业目录、沙箱策略、串行队列、超时整组收走、清理
- [x] 2.4 `createPdfRasterizer`：wasm + `encodePng`（从 host `png-thumbnail.ts` 搬过来，host 改为引用）
- [x] 2.5 `createDocumentRenderer`：缓存目录布局、键含转换器版本、按总量（512 MB）回收最久没用的条目
- [x] 2.6 真转换用例（`runIf(sofficeFound)`），夹具（手写两页 docx）放本包 `test/`；
      2026-10-17 在本机 LibreOfficeDev 下跑通（见验收记录）
- [x] 2.7 变异：探测优先级（红 3 条）、额外可写根（红 1 条）

## 3. 平台资源（`@topos/plugin-node-api`）（S）——**已撤回**（design §十三：越界）

- [x] ~~3.1~~（已撤回）`DocumentRenderAccess` 接口（格式无关）+ `platformNeeds.documentRender` + `PluginRunContext.documentRender`
- [x] ~~3.2~~（已撤回）不涉及插件清单版本：新增的是 `plugin-node-api` 的可选字段；平台只把资源交给申请了它的 owner（`plugin-runtime`）

## 4. 插件 `@topos/plugin-document-render`（M）

- [x] 4.1 `render_document` 工具：入参校验、页码解析与上限、路径闸、失败三段式
- [x] 4.2 不可用 → 空工具表；卡片状态由插件经通用口子 `declares.readiness` 自报（§十三；第一版「按 `platformNeeds.documentRender` 判申请者」已撤回）
- [x] 4.3 工具描述过 prompt-hygiene 三原则与 `no-internal-jargon-in-model-text`
- [x] 4.4 领域无关跳闸用例新立一份（词表从既有几份逐条搬），`CLAUDE.md` 表加一行
- [x] 4.5 `CAPABILITY_BLOCKS` 已退役；进发行清单 `distribution/topos-plugin-bundles.json` 的 cli 与 desktop 两个 profile（缺省开）
- [x] 4.6 变异：不可用仍物化（红 1 条）、工具扩展无视口袋（红 2 条）

## 5. 组合根接线（Wire）（M）——**5.1–5.4、5.6 已撤回**（design §十三：组合根不具体化插件的渲染器）

- [x] ~~5.1~~（已撤回）host：`startDaemon` 产线探测 → 具体化一个 renderer → `officePreview.convert` + 平台资源
- [x] ~~5.2~~（已撤回，`office-preview.ts` 回到 main 原样）host：`office-preview.ts` 降级文案改成面向用户的说法（`control/rules/user-facing-copy.md`）
- [x] ~~5.3~~（已撤回）host：接线用例改为「注入探测结果」，并断言预览与插件拿到的是同一实例
- [x] ~~5.4~~（已撤回）CLI：平台资源交到插件；领域无关禁词表全绿
- [x] 5.5 `Read` 读回缓存路径的用例
- [x] ~~5.6~~（已撤回）变异：预览另造实例（host 红 1 条）、插件另造实例（acceptance 红 2 条）、命令行不交资源（红 1 条）

## 6. 界面（**需要 UX 初稿，先出图写进本 change 再实现**）（M）

- [x] 6.1 UX 初稿（v2 已就绪：design §十二、`specs/document-render/spec.md`、`assets/`；**2026-10-16 用户确认**，v2 只改版本门槛文案）：「插件」页卡片的四种状态（可用 / 未安装 / 路径无效 / 受限环境跑不起来），
      含安装引导与「自定义 LibreOffice 路径」入口；亮暗两档；按 `control/rules/ux-design-principles.md`
      （状态判据只有一处且不只靠颜色、缺省态不摆标记、不吐内部标识）
- [ ] 6.2 资料库 / 会话文件预览里 Office 文件降级态的说明（S-DR-03）——**待「插件贡献预览提供方」原语**：Office 预览本身已退回 main 原样（产线不接转换器），在平台有通用原语、插件能把预览提供方注册进 `preview.seam` 之前，没有可说明的降级
- [ ] 6.3 实现 + 对照初稿验收——**部分**：S-DR-01 四种状态的文字由插件就绪自报落到卡片既有的「已启用，但……」一行（界面无需改码），「路径无效」一句改指本插件的「配置」；S-DR-02 配置二级页已实现（插件自有 surface：状态块、下载页、重新检测、路径输入 / 保存 / 清空，行为用例 `test/surface/ui/DocumentRenderSettings.test.tsx`）；**桌面端真机截图与对照初稿验收未做**。2026-10-16 T4 重试：见下方验收记录；未取得可操作窗口，仍保持未完成

## 7. 文档与验收

- [x] 7.1 `CLAUDE.md`：包数、插件表、领域无关跳闸表
- [x] 7.2 `desktop-packaging` 技能：wasm 资产的体积与「每切包都要验」一条——重做后它在 `plugin-catalog/node_modules`，不在 sidecar
- [ ] 7.3 端到端：装了 LibreOffice 的 macOS 上，桌面端打开 docx 能预览；对话里让模型渲染一份
      十页演示文稿的 3 页并读回（6.2 落地前用 `image_describe`），记录耗时，写进下方验收记录。
      2026-10-16 T4 只完成 LibreOffice CLI 冒烟；模型调用、读回和耗时未验收
- [x] 7.4 `topos-prompt-hygiene-and-web-access/tasks.md` 已知口子里「PPTX → PNG 渲染工具没做」那条改指向本 change

## 8. 平台侧重做（design §十三）

- [x] 8.1 撤回 `DocumentRenderAccess` 全链（node-api / plugin-runtime / host / cli，含两包对渲染库的依赖与 dependency-audit 豁免）；平台八包对 merge-base 的差异只剩 8.3 的通用口子
- [x] 8.2 渲染器由插件自建（`renderer-source.ts`，按插件代 + 进程上下文惰性造一个）；运行装配、就绪自报、配置页共用
- [x] 8.3 通用口子「插件自报就绪状态」（`openspec/changes/topos-plugin-readiness-status`），本插件接入 `document-render.readiness`
- [x] 8.4 Office 预览退回 main 原样；`PREVIEW_DISABLED` 那句点了插件名的文案随之撤回
- [x] 8.5 PNG 编解码回到 `@topos/host` 的 `png-thumbnail.ts`（及用例）；渲染库自带一份
- [x] 8.6 配置二级页 S-DR-02：插件自有 surface + `document-render.settings.{read,save,redetect}`
- [x] 8.7 验收改为「真插件 + 主机事实替身」（只会答版本号的假 `soffice` 经配置路径交给插件、手写 PDF 由真 PDFium 光栅化），宿主与命令行各一份；桌面打包用例改查插件目录里的 PDFium
- [x] 8.8 变异：插件运行贡献不用自己的渲染器 → 插件红 1 条、验收红 3 条（宿主 2、命令行 1）；配置页保存相对路径 → 插件红 1 条、验收红 1 条；就绪不并入 `needsConfig` 见 `topos-plugin-readiness-status` 1.3。均已逐字节还原
- [x] 8.9 独立评审修订：「路径无效 / 配置读不出来」两句里的路径过长时截短（保留开头与文件名、中间省略），整句不超过
      就绪自报上限 400 字（`test/status.test.ts` 4 条；变异「不截短」→ 红 2 条，已还原）；「无法启动」一句去掉与卡片
      前缀「已启用，但」叠出的第二个「但」。首次探测预热：插件激活时拿不到 `ProcessContext`，没有零平台改动的预热入口，
      保持已知口子

## R3 · LibreOffice 开发版版本识别（2026-10-17）

- [x] UX：归档亮/暗版本数据示意图；沿用已确认的 S-DR-02 v2 可用态，仅把动态版本值
      换成开发版原串。图片不是新 UI 方案，未获单独确认；本次不改页面组件、文案模板或交互。
- [x] 根因：`parseSofficeVersion` 只认 `LibreOffice `，本机 `soffice --version` 的
      `LibreOfficeDev 26.8.0.0.alpha0 2c87e51eeaa2b413ff4ae097b2705eea1995d8e5`
      返回 `undefined`，于是 `probeStatus` 走 `cannot-run`；就绪自报为 `ready: false`，
      配置页落入不可用态。
- [x] 版本用途：主、次版本用于最低门槛（当前 26.2）；完整 `text` 进入状态、配置页
      与 PDF 缓存键。开发版 `26.8.0.0.alpha0` 高于最低维护线，按可用处理并保留完整后缀；
      同为 26.2 的 alpha/beta/rc 不当作正式版通过最低门槛。页面直接展示原始版本号，
      既有可用态已能如实表达，不增加页面文案。
- [x] 样本来源：开发版是 2026-10-17 本机原样输出；正式版 `24.8.2.1`、`7.6.4.1`
      和 `26.2.0.0.beta1` 的版本号来自
      [TDF 预发布源码目录](https://dev-builds.libreoffice.org/pre-releases/src/)，测试中的
      命令输出形式据版本号构造，**不是实机输出**。Collabora 的 `26.04.0.1` 来自
      [其项目 issue 的 LOKit version](https://github.com/CollaboraOnline/online/issues/15053)，
      **不是 `soffice --version` 原串**；其[官方命令行说明](https://help.collaboraoffice.com/latest/en-US/text/shared/guide/start_parameters.html)
      表明可用 `soffice --version` / `--convert-to pdf`，但没有获得实机输出及与 TDF 26.2
      安全门槛等价的证据，暂不判兼容。OpenOffice 的 `4.1.17` 来自
      [Apache 官方公告](https://openoffice.apache.org/blog/announcing-apache-openoffice-4-1-17.html)，
      测试输入同样据产品名与版本号构造；产品明确排除。两者均维持现有 `cannot-run`
      安全回退，不误报为 `not-installed`；Collabora 兼容性仍待真实 CLI 与转换样本裁决。
- [x] TDD / Wire：开发版解析用例先红 1 条；最低线 beta 用例先红 1 条；渲染器
      状态用例先红 2 条，再修实现。真配置路径的假 `soffice` 同时让就绪自报为
      `ready: true`、配置页读到原样版本号。两包完整 Vitest 分别 65/65 与 58/58，
      typecheck 和 lint 均通过。
- [x] 变异：去掉 `LibreOfficeDev` 分支 → 红 1 条；放进 OpenOffice 品牌 → 红 1 条；
      去掉最低线预发布限制 → 红 1 条；三处均逐字节还原。
- [x] 独立新上下文评审已完成；发现与处理见下一项。
- [ ] 最终推送门禁待补。
- [x] 独立评审发现：开发版同版本号不同构建哈希可命中旧 PDF 缓存；跨实例回归用例先红
      1 条，补完整版本输出与执行路径的摘要作为缓存签名后转绿；状态版本仍供界面展示。
      变异「缓存键退回仅用展示版本」→ 红 1 条，逐字节还原。最低支持线预发布版被拒时
      现有「低于 26.2」文案不准确；S-DR-01 亮暗文字初稿**先于实现归档**，用户于
      2026-10-17 在本会话明确确认后才实现。Apache 官方链接已补 `.html`。
      评审另核对边界、样本及 UX 归档顺序，无其他发现。
- [x] 评审修订后两包完整 Vitest 分别 66/66 与 58/58，typecheck、lint 通过；
      新文案与已确认初稿逐字比对。实现后桌面真机截图对照验收未做，不能以初稿代替。
- [x] 二次评审（2026-10-17）：版本正则的行首锚点只认第一行，`--version` 的标准输出若在版本行前
      多一行（个别发行版的告警）会退回「无法识别」。改为按行首匹配（`m` 标志；行首只容空格与制表符，不跨行吞空行，避免大段空行下的二次回溯），仍要求品牌名在行首，
      `Not LibreOffice …` 不被误认。用例「版本行前有其他输出行时仍按行首识别」先红 1 条后转绿；
      变异「去掉 `m` 标志」→ 红 1 条，已还原。S-DR-01 预发布版提示初稿用户在本轮评审中再次确认；
      渲染脚本与图上的「待确认」字样是初稿当时的标注，保持原样不重渲。

## 后续（不在本轮）

- 「插件贡献预览提供方」通用原语（另立项）：落地后 Office 预览改由本插件注册提供方，S-DR-03 随之实现

- 按需下载 LibreOffice（design §三 (c)）：下载、钉死 sha256、三平台解包、quarantine、进度 UX
- 页图缓存的回收策略细化

## 验收记录

- 2026-10-15，macOS 26 arm64，**未安装 LibreOffice**：注入替身的全部用例通过；`real-soffice.test.ts` 按设计跳过。
  7.3 端到端（真 LibreOffice 下桌面预览 docx、模型渲染十页演示文稿的 3 页并读回、耗时）**未做，待真机**。
- 2026-10-16，T4 macOS 本机复核（**受阻记录，非 6.3/7.3 验收完成**）：
  - `/Applications/LibreOffice.app` 不存在；`soffice --version` 输出 `LibreOfficeDev 26.8.0.0.alpha0 …`，可执行文件来自 Codex 运行时。`packages/topos-document-render/src/version.ts` 的 `parseSofficeVersion` 只匹配 `LibreOffice <版本>`，无法解析这个 `LibreOfficeDev` 前缀；对已构建的 `dist/version.js` 调用 `parseSofficeVersion('LibreOfficeDev 26.8.0.0.alpha0')` 实际返回 `undefined`。所以即使 CLI 转换成功，也不能认定插件就绪，更没有满足“安装了正式 LibreOffice”的验收前提。
  - `soffice --headless --convert-to pdf --outdir /private/tmp/t4-lo-smoke packages/topos-app/test/fixtures/pptx-preview.pptx` 退出 0，生成 `/private/tmp/t4-lo-smoke/pptx-preview.pdf`；`ls -lh` 显示约 21 KB，Python 读取显示 21,786 字节及 `%PDF-1.7` 文件头。该实验只验证命令行可转换仓库夹具。
  - 独立工作树执行 `pnpm install --frozen-lockfile --prefer-offline`、`pnpm -r --filter '!topos-desktop' --filter '!@topos/app' run build`、`node packages/topos-desktop/scripts/prepare-bundle.mjs`，三条均退出 0。`file -b packages/topos-desktop/src-tauri/binaries/topos-host-aarch64-apple-darwin` 返回 `Mach-O 64-bit executable arm64`。
  - `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk pnpm --filter topos-desktop dev` 首次在 UI 包产物未齐时失败，第二次因缺上述 Tauri binary 失败。补齐后第三次的 `ps` 显示 `target/debug/topos-desktop` 与其 `topos-host` 子进程，但 `curl http://localhost:5173/` 退出 7（无法连接），当前 UI 工具的应用清单也没有该调试窗口。
  - 后续须在可操作的桌面窗口且插件能识别的 LibreOffice 安装下补拍 S-DR-01/02、对照 v2 初稿，并让模型调用 `render_document` 渲染十页演示文稿中的 3 页、读回并记录耗时。本轮未取得截图，也未执行模型调用或预览。
- 2026-10-17，macOS 26 arm64，本机 `LibreOfficeDev 26.8.0.0.alpha0`（上一条的版本识别问题已由 R3 修复）：
  `@topos/document-render` 的 `real-soffice.test.ts` 实际跑通两页 docx → PDF → 两页 PNG；
  7.3 所列桌面预览与模型对话端到端仍未执行。

## 已知口子

- **`soffice` 读不受限 + 外链触网不是强制边界**：沙箱只收写（作业目录之外一律不可写），读整个文件系统
  不受限，凭证目录也读得到——core 的 `SandboxPolicy` 没有拒读这一档，加它要改四个后端；网络沙箱管不住，
  链接更新 / 字段更新 / OLE·DDE / 宏的关闭靠预置配置，是否真的不触网待真机抓包
- 第三方声明未落：PDFium（BSD-3-Clause / Apache-2.0）及其内含组件（FreeType、libjpeg、zlib 等）的许可证
  文本没有随安装包分发；`@hyzyla/pdfium` 自身 MIT
- 发布后第一次打开 Office 产物可能仍是降级态（预览在后台生成），要重新打开一次；没有「预览就绪」推送
- 渲染图与 PowerPoint / Keynote 的实际效果不保证一致；本机缺字体时差异更大
- 用户直接给的、未嵌入中日韩字体的 PDF 会缺字（wasm 里的 PDFium 够不着系统字体）
- Windows 注册表探测一档未做；`soffice.com` 的等待行为、四个沙箱后端下真转换、外链是否触网、首启耗时均待真机
- 渲染器状态在 30 秒 TTL 过期后刷新；配置页的「重新检测」与保存会立即丢掉缓存
- 首次探测超过 3 秒时，那一次「插件」页卡片不显示缺口（就绪自报有界等待，见 `topos-plugin-readiness-status`）
- Office 文件预览仍不可用（与 main 一致），待「插件贡献预览提供方」原语
