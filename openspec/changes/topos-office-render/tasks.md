# 任务

规模估计按「一个实现代理的工作量」计：S ≈ 半天以内，M ≈ 一天，L ≈ 两天以上。
合计约 **8–11 个工作日**（不含按需下载 (c)）。

## 0. 裁决（实现前）

- [x] 0.1 design §十 五个点逐条裁决，结论写回 design.md（§十「裁决」小节；实施偏差见 §十一）

## 1. Spike（结论回填 design §九；不达标就改 design 再往下）

- [x] 1.1 S1 探测与版本：路径表与最低版本 7.0 已定；`soffice.com` 等待行为**待真机验证**；注册表一档推迟（S）
- [x] 1.2 S2 光栅化库选型：`@hyzyla/pdfium@2.1.13`，已实测（M）
- [ ] 1.3 S3 受限执行：策略据代码核实；四个后端下真转换与外链触网**待真机验证**（M，需要三平台机器）
- [x] 1.4 S4 缺字体表现：裁为第一版不提示；实际表现**待真机验证**（S）

## 2. 共享库 `@topos/document-render`（L）

- [ ] 2.1 建包（package.json / tsconfig / vitest / eslint，照 `@topos/doctor`）
- [ ] 2.2 `locateSoffice`：五档探测 + 优先级 + 显式配置无效不回退 + 短 TTL 缓存（Red → Green）
- [ ] 2.3 `createSofficePdfConverter`：作业目录、沙箱策略、串行队列、超时整组收走、清理
- [ ] 2.4 `createPdfRasterizer`：wasm + `encodePng`（从 host `png-thumbnail.ts` 搬过来，host 改为引用）
- [ ] 2.5 `createDocumentRenderer`：缓存目录布局、键含转换器版本、LRU 上限
- [ ] 2.6 真转换用例（`runIf(sofficeFound)`），夹具放本包 `test/`
- [ ] 2.7 变异：探测优先级、额外可写根

## 3. 平台资源（`@topos/plugin-node-api`）（S）

- [ ] 3.1 `DocumentRenderAccess` 接口（格式无关）+ `platformNeeds.documentRender` + `PluginRunContext.documentRender`
- [ ] 3.2 协议/契约若涉及插件清单版本，只抬次版本

## 4. 插件 `@topos/plugin-document-render`（M）

- [ ] 4.1 `render_document` 工具：入参校验、页码解析与上限、路径闸、失败三段式
- [ ] 4.2 缺资源 / 不可用 → 空工具表；卡片状态（needsConfig 一类）
- [ ] 4.3 工具描述过 prompt-hygiene 三原则与 `no-internal-jargon-in-model-text`
- [ ] 4.4 领域无关跳闸用例新立一份（词表从既有几份逐条搬），`CLAUDE.md` 表加一行
- [ ] 4.5 进 `CAPABILITY_BLOCKS`（缺省开）、plugin-catalog 打包清单
- [ ] 4.6 变异：缺资源时的空工具表

## 5. 组合根接线（Wire）（M）

- [ ] 5.1 host：`startDaemon` 产线探测 → 具体化一个 renderer → `officePreview.convert` + 平台资源
- [ ] 5.2 host：`office-preview.ts` 降级文案改成面向用户的说法（`rules/user-facing-copy.md`）
- [ ] 5.3 host：接线用例改为「注入探测结果」，并断言预览与插件拿到的是同一实例
- [ ] 5.4 CLI：平台资源交到插件；领域无关禁词表全绿
- [ ] 5.5 `Read` 读回缓存路径的用例
- [ ] 5.6 变异：预览与工具共用同一实例

## 6. 界面（**需要 UX 初稿，先出图写进本 change 再实现**）（M）

- [x] 6.1 UX 初稿（v1 已就绪：design §十二、`specs/document-render/spec.md`、`assets/`；状态为初稿，**未经用户确认**）：「插件」页卡片的四种状态（可用 / 未安装 / 路径无效 / 受限环境跑不起来），
      含安装引导与「自定义 LibreOffice 路径」入口；亮暗两档；按 `rules/ux-design-principles.md`
      （状态判据只有一处且不只靠颜色、缺省态不摆标记、不吐内部标识）
- [ ] 6.2 资料库 / 会话文件预览里 Office 文件降级态的说明（同一句话不在两处重复出现）
- [ ] 6.3 实现 + 对照初稿验收

## 7. 文档与验收

- [ ] 7.1 `CLAUDE.md`：包数、插件表、领域无关跳闸表
- [ ] 7.2 `desktop-packaging` 技能：sidecar 新增 wasm 资产的体积与「每切包都要验」一条（若 S2 选的库需要）
- [ ] 7.3 端到端：装了 LibreOffice 的 macOS 上，桌面端打开 docx 能预览；对话里让模型渲染一份
      十页演示文稿的 3 页并读回（6.2 落地前用 `image_describe`），记录耗时，写进下方验收记录
- [ ] 7.4 `topos-prompt-hygiene-and-web-access/tasks.md` 已知口子里「PPTX → PNG 渲染工具没做」那条改指向本 change

## 后续（不在本轮）

- 按需下载 LibreOffice（design §三 (c)）：下载、钉死 sha256、三平台解包、quarantine、进度 UX
- 页图缓存的回收策略细化

## 验收记录

（待填）

## 已知口子

- 沙箱接缝不管网络：`soffice` 解析文档时的外链拉取只能靠转换参数关掉，不是强制边界（S3 核实后补实情）
- 渲染图与 PowerPoint / Keynote 的实际效果不保证一致；本机缺字体时差异更大
