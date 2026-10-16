# 设计：Office 文档渲染成页图

本文是**诊断 + 设计**，不含实现。实现代理只读本文与 `tasks.md` 即可动手；凡标「spike」的
结论未经实测，实现前必须先验。

## 一、现状事实

### 1.1 `officePreview` 的完整调用链（全部在 `packages/topos-host/src/`）

```
main.ts  startFromArgv(argv)               ← 产线入口，壳拉起的就是它
  └─ startDaemon({ argv, env })            ← 不带 officePreview（main.ts:704）
       └─ createDesktopHost(target, {...(options.officePreview === undefined ? {} : …)})
            └─ new ToposHost({... officePreview})       （host-options.ts:71，类型 ConfiguredOfficePreviewOptions）
                 └─ createHostProcessContext(options)   （host-process.ts）
                      previewProviders = [
                        pdf-direct@1, pptx-direct@1,     ← createBuiltInDirectPreviewProviders()
                        image-thumbnail,
                        ...(officePreview ? [libreoffice-pdf@1] : [])   ← 产线恒为空
                      ]
                      └─ core createProcessContext → createPreviewSeam({ providers, blobs })
```

- `DaemonOptions.officePreview` 注释写「显式受限的 Office 预览转换器；不给即不启用」——设计上就
  要求部署方注入，但**没有任何部署方去注入**。`grep officePreview` 在 `src/` 外只命中两处测试
  （`test/office-preview-wire.test.ts`、`plugin-acceptance/.../library-attach.test.ts`），都是假转换器。
- `topos daemon start`（命令行）是后台服务的**客户端**，不自己 `startDaemon`；壳
  （`topos-desktop/src-tauri/src/daemon.rs` 的 `daemon_command`）只往子进程注入 `TOPOS_HOME` 与
  `TOPOS_PLUGIN_CATALOG_ROOT` 两个环境变量。所以「产线」只有一条：壳 → `topos-host` 的
  `startFromArgv`，修这一处就够。
- 选择顺序：`pptx-direct@1` 排在 LibreOffice 之前，**PPTX 在预览面上永远走 webview 阅读器**，
  不会到 LibreOffice。这对界面是对的，但意味着「模型工具复用预览接缝拿 PDF」这条路对 PPTX
  走不通（见 §四 方案 C 的否决理由）。

### 1.2 桌面端与命令行能否拿到 LibreOffice

| 宿主 | 今天 | 能不能拿到 |
| --- | --- | --- |
| 桌面（Tauri 壳 + `topos-host` sidecar，自带 Node） | 不探测、不分发 | 只能靠本机已装。**壳从 Finder/Dock 启动时 macOS 给的 `PATH` 是 `/usr/bin:/bin:/usr/sbin:/sbin`**，Homebrew 与 `/Applications/LibreOffice.app` 都不在上面，只查 `PATH` 必然找不到 |
| 命令行（用户终端里的 Node） | 不探测 | 继承用户 shell 的 `PATH`，Linux 发行版装的 `soffice` 一般能找到；macOS 的 `.app` 仍不在 `PATH` 上 |
| 模型经 `Bash` 自己调 | 第三方技能（`topos-experts` 的 pptx 技能、`topos-skills` 的 minimax-docx/xlsx）都这么写 | 沙箱环境表是空的（`run-driver.ts` 的技能安装注释记着 `$HOME` 为空、`PATH` 里没有 git/npx），实际跑不通；且不受我们控制 |

本机实测：无 `soffice`、无 LibreOffice.app；装着 WPS（`wpsoffice.app/Contents/MacOS/wpscli`）——
不在本设计范围，不探测 WPS。

另：本机装的 DeepSeek Harness 0.2.0-rc.2（999 MB）**安装包里没有 LibreOffice 二进制**；它的
`office-pptx` 技能要求「只用 `load_workspace_dependencies` 交来的 LibreOffice Kit 路径，不许找系统
`soffice`」，`~/.dsh` 下也没有已落地的 Kit。即对照产品走的是**按需交付的独立组件**，不是装进
主安装包，也不是用系统安装。它具体怎么下载、放哪里，本机看不到，不作推断。

### 1.3 `desktop-packaging` 技能里与本事相关的约束（`.agents/skills/desktop-packaging/SKILL.md`）

- 四个切包：macOS arm64 / x64、Windows x64、Linux x64；CI **每个切包在原生 runner 上打**，不交叉编译。
- 包里已带一份 Node（`topos-host`，单文件 105 MB / Windows 81 MB）。
- 「三样必须换成目标平台的料」+ `src-tauri/binaries` **从不自清**：多一样按三元组取的大件，就多一
  条「装得上、起不来」的路。
- macOS 签名是 ad-hoc + 三条豁免；**签名是整体替换不是叠加**，Tauri 重签会打开强化运行时，
  上游自带的豁免被换掉——Node 就因此被内核以 133 杀掉、输出全空。LibreOffice.app 内有上百个
  dylib 与多个可执行文件，同样的事会以更多种形态发生。
- 仓库对原生依赖的态度（`image-preview.ts` 文件头）：宁可降级也不引原生依赖，理由正是交叉编译。

## 二、渲染管线

```
源文件字节 ──soffice --headless --convert-to pdf──▶ PDF ──光栅化（进程内 wasm）──▶ 每页 PNG
            （一次子进程，按源内容摘要缓存）              （按 PDF 摘要 + 页 + 尺寸缓存）
```

- **只让 LibreOffice 产 PDF。** 这正是桌面预览已经要的产物（`libreoffice-pdf@1`），两个消费者
  共用一次转换。`soffice --convert-to png` 对演示文稿只出第一页，逐页导出要么每页一次子进程
  （一次 1–3 秒量级，十几页不可接受），要么依赖各版本表现不一的过滤器参数——不走。
- **PDF → PNG 在 sidecar 进程内用 wasm 做**，候选 PDFium 的 wasm 构建（spike S2 选定具体包、
  核许可证、量体积与中日韩字形）。不选 `pdfjs-dist + canvas`：canvas 是原生模块，要按三元组取料，
  正撞 §1.3 那条。PNG 编码复用 `topos-host/src/png-thumbnail.ts` 的 `encodePng`（`node:zlib`），
  随实现搬进共享库。
- 尺寸：按**长边像素**而不是 DPI（缺省 1568，上限 2048）。识图模型对过大的图会自行缩小，DPI 对
  A4 与 16:9 页面给出的像素差很多，长边才是模型侧真正在意的量。
- 并发：转换器进程级串行（一个队列，并发 1），每次转换用**独立的临时用户目录**
  （`-env:UserInstallation=file:///…`），避免与用户自己开着的 LibreOffice 抢配置锁；单次超时
  120 秒，超时整组收走（`detached`）。
- 缓存：PDF 进对象库（内容寻址，与预览共用；`libreoffice-pdf@1` 现有的内存缓存键
  `libreoffice-pdf@1:<digest>` 保留），键里加转换器版本（`soffice --version` 的版本号），
  换了 LibreOffice 版本自动失效。页图落在 §五 的缓存目录。

## 三、LibreOffice 从哪来：三选一

| | (a) 探测本机已装 | (b) 随安装包分发 | (c) 首次使用时按需下载 |
| --- | --- | --- | --- |
| 体积 | 0 | 每个切包 +285 MB（macOS arm64 dmg）/ +295 MB（macOS x64）/ +358 MB（Windows msi）/ +210 MB（Linux deb tar），解开后近 1 GB 量级；当前包约 100 MB 量级，**变成四倍** | 安装包 0；首次用时下同样体积 |
| 签名 / 平台料 | 无 | 每个切包一份目标平台的 LibreOffice，第四样「必须换成目标平台的料」；macOS 要对嵌套 .app 重签并逐个补豁免，§1.3 那类 133 死法风险成倍 | 下载物不进我们的签名链；macOS 落地后有 quarantine 属性，要处理（不在包内，不触发重签问题） |
| 校验 | 不适用（用户自己装的） | 构建期 | TDF 发布页每个包都有 `.sha256` 与 `.asc`（2026-10-15 实测 26.8.1 存在）；我们**在清单里钉死 sha256**，不信运行时下载到的校验文件 |
| 离线 / 内网 | 可用 | 可用 | 首次必须联网；企业内网、国内访问 TDF 镜像慢都是现实问题 |
| 版本控制 | 不受控，要做最低版本检查 | 完全受控 | 受控 |
| 许可 | 无 | MPL-2.0，可再分发，要附源码获取说明 | 同左（我们只是代下） |
| 解包 | 无 | 构建期 | macOS `hdiutil attach` 拷 `.app`；Windows `msiexec /a` 管理员解包（不安装、不写注册表）；Linux deb 解包。三套平台代码 + 失败恢复 |

**推荐：第一版只做 (a)，(c) 列为后续、(b) 否决。**

- (b) 把安装包体积翻四倍，且新增一样逐切包、逐签名的大件，正是 `desktop-packaging` 用三次事故
  换来的那几条教训所防的东西。为一个「做 PPT 时核对版面」的功能付这个代价不成比例。
- (c) 是对照产品的做法，体验最好，但它是一整块独立工作（下载、断点、钉死校验、三平台解包、
  quarantine、升级与回收、设置页进度 UX），且必须联网。先用 (a) 把整条管线、工具、降级与界面
  走通，有了真实使用数据再决定值不值得做 (c)；(c) 只是给 (a) 的探测器多一个「我们自己下载的
  那份」候选位置，§四 的形态不需要为它改。
- (a) 的代价是需要用户自己装一次 LibreOffice。降级文案必须让用户知道装什么、去哪装、装完要不要
  重启（不用：见 §六）。

### 3.1 探测规则（(a) 的具体内容）

按顺序，**只做文件存在性检查 + 可执行检查，不 spawn 登录 shell**（`plugin-external-agent` 的
`cli-paths.ts` 同一条规矩）；命中后再 spawn 一次 `--version` 取版本并做最低版本检查
（最低版本由 spike S1 定）：

1. 用户显式配置：用户级 `config.json` 的 `topos.documentRender.sofficePath`（两个组合根共读，同
   `topos.mcp` 先例）。给了就只认它，不再往下找；它不存在或不可执行时报「配置的路径无效」，
   而不是悄悄换一个。
2. macOS：`/Applications/LibreOffice.app/Contents/MacOS/soffice`、
   `~/Applications/LibreOffice.app/Contents/MacOS/soffice`。
3. Windows：`%ProgramFiles%\LibreOffice\program\`、`%ProgramFiles(x86)%\LibreOffice\program\`；
   注册表 `HKLM\SOFTWARE\LibreOffice\UNO\InstallPath`（经 `reg query`，spike S1 核实键名与
   `soffice.com` / `soffice.exe` 该用哪个——前者是控制台入口、会等转换结束）。
4. Linux：`/usr/lib/libreoffice/program/soffice`、`/opt/libreoffice*/program/soffice`、
   `/snap/bin/libreoffice`。
5. `PATH` 上的 `soffice` / `libreoffice`；外加 `/opt/homebrew/bin`、`/usr/local/bin`（理由见 §1.2）。

探测结果是**主机事实**，进程级缓存，带一个短 TTL（如 30 秒）——这样用户装完 LibreOffice 后
下一条消息就能用上，不必重启后台服务；运行装配时读缓存，不在热路径上 spawn。

## 四、能力形态与包归属

约束（都来自 `CLAUDE.md` 与代码现状）：

- 组合根是唯一具体化接缝的地方；转换器（起本机进程）是主机事实，必须在组合根具体化。
- 模型工具的现行方向是**插件贡献**：`run-driver.ts` 里宿主自带工具的 `extraTools` 已经清空，
  图像两块、技能安装等全部走插件 `toolExtensions`；插件才有「插件」页卡片、开关与「还差一件配置」
  这一套用户可见面。
- `@topos/cli` 的 `src/` 有领域无关禁词表（`pptx`、`powerpoint`、`演示文稿` 等），命令行组合根里
  不能出现格式知识；`@topos/host` 只对 `office-preview.ts` 一个格式适配器开了豁免。
- 两个组合根互不依赖，组合根也不依赖插件包；能被两者共用的只有 core、doctor、plugin-* 平台包。
- `preview.seam` 样板：接口在下层定义、实现由宿主传、缺省不接、不接是明确降级。

### 方案

- **A（推荐）：共享库 + 平台资源 + 插件。**
  - 新共享库 `@topos/document-render`（定位同 `@topos/doctor`：自己不具体化任何接缝，
    `ProcessRunner` / `SandboxSeam` / `BlobStore` 由调用方传入）。内容：`locateSoffice`（§3.1）、
    `createSofficePdfConverter`（字节 → PDF，§二、§五）、`createPdfRasterizer`（wasm）、
    `createDocumentRenderer`（前两者 + 缓存 + 串行队列，对外只暴露**格式无关**的接口）。
    格式知识（扩展名、媒体类型、`soffice` 这个名字）全在这里。
  - `@topos/plugin-node-api` 定义领域无关的平台资源接口 `DocumentRenderAccess`
    （`render({ path, pages, longEdge, signal }) → { totalPages, pages: [{ page, path, width, height }] }`，
    外加 `status()` 给卡片用），插件经 `PluginRunContribution.platformNeeds.documentRender: true`
    申请，组合根经 `PluginRunContext.documentRender` 交付——与 `delegatedWritableRoots` 同一条路。
  - 两个组合根各自：探测 → 具体化**一个** `DocumentRenderer` →
    host：同一实例的 `toPdf` 喂 `officePreview.convert`（修好桌面预览）+ 作为平台资源交给插件；
    CLI：只作为平台资源交给插件（CLI 侧代码只出现 `documentRender` 这类格式无关的名字）。
  - 新插件 `@topos/plugin-document-render`：工具 `render_document`（§七）；拿不到平台资源或
    `status()` 为不可用 → **返回空工具表**（`imageUnderstandingToolExtension` 同一写法）；卡片
    显示「需要 LibreOffice」+ 安装引导。
- **B：宿主自带工具。** 转换器与工具都放 `topos-host`，经 `extraTools` 装。否决：逆着插件化方向
  （`extraTools` 刚清空），没有开关与卡片面可承载「缺 LibreOffice」的说明；命令行拿不到。
- **C：工具复用 `preview.seam`。** 插件拿 `ProcessContext` 上的预览接缝，对源文件要一份 PDF 再
  光栅化。否决：PPTX 被 `pptx-direct@1` 先截走（§1.1），要给 core 的预览接缝加「按产出类型选
  提供方」的新语义；预览接缝是界面面的概念（降级形态、`kind`），拿它当模型工具的转换端口是
  借道。且命令行仍然缺实现。
- **D：插件自己经插件进程能力（`process` native capability，`source: system`）起 `soffice`。**
  否决：现行系统可执行文件解析只查 `PATH` 或要用户手选（`process-executable-resolver.ts`），
  `.app` 内的 `soffice` 找不到；这条进程能力**不做文件效果的沙箱**（`network` 只是声明位）；
  且桌面预览拿不到同一个转换器。

A 的代价：多两个包（一个库、一个插件），`CLAUDE.md` 的包表与插件表要改；`plugin-node-api` 多一个
平台资源。换来的是：转换器只在组合根具体化一次、预览与工具共用、两个组合根都装得上、格式词
不进命令行源码树、降级有现成的用户可见面。

**工具名用 `render_document` 而不是 `office_render`**：它对 PDF 同样成立（PDF 直接光栅化，不起
LibreOffice），名字不该把能力说窄；对照产品的降级工具也叫这个名字，模型有先验。

## 五、沙箱与输出落点

- **`soffice` 走 `exec.runner`，先经 `exec.sandbox` 包装**——它解析的是不可信文档，正是该被关
  起来的那类进程。不另起一条子进程路径；不走 `exec.searchRunner`（那条刻意不穿沙箱）。
- 策略：`mode: 'read-only'`，`workspaceRoot` = 本次转换的**私有作业目录**（转换器把源字节写进去，
  不让 `soffice` 直接读工作区），`extraWritableRoots` = [作业目录]；用户目录
  （`-env:UserInstallation`）与 `TMPDIR` 都指进作业目录。转换结束整目录删除。
  这样转换器既不依赖某次运行的工作区，也能被桌面预览（没有运行上下文）调用。
- **fail-closed**：本机没有可用沙箱后端时 `confine` 抛 `SandboxUnavailableError`，转换失败并如实
  说明，**不退回不受限执行**（`exec/sandbox.ts` 的 D7）。spike S3 要实测：Seatbelt 下
  LibreOffice 能否在只读 + 作业目录可写的策略里完成转换（字体缓存、`~/Library` 下的写入、
  共享内存）；Windows ACL 后端与 Linux bwrap/Landlock 同测。若某平台跑不起来，该平台就是
  「LibreOffice 已找到，但无法在受限环境中运行」这一降级，不是放开沙箱。
- **网络**：沙箱接缝只管文件效果，管不住网络。文档内的外链图片/链接对象在无头转换时是否会被
  拉取，spike S3 一并核实；若会，转换参数里关掉链接更新（具体开关以实测为准），并记进已知口子。
- **页图落点：`<home>` 下的派生缓存目录，不落工作区。** 形如
  `<home>/cache/document-render/<pdf-sha256>/<longEdge>/page-<n>.png`，由 sidecar 进程（不是
  `soffice`）写入。理由：
  1. 只读运行也要能核对版面；写工作区要过 `guardWriteMode`，只读下就整件工具不能用。
  2. 核对用的渲染图不是交付物，落进工作区会污染用户目录，还会被资料库收录。
  3. `Read` 只拦凭证文件（`guardReadPath`），读得到 `<home>` 下的这个目录；需在实现里用一条
     用例钉住「`Read` 能读回 `render_document` 返回的路径」，防将来 `Read` 收紧时整条链静默断掉。
  4. 内容寻址天然去重；源文件改了摘要就变，不会读到旧图。
  缓存回收：按目录总量上限（如 512 MB）LRU 清理，记进已知口子起步即可。
- 「模型可见即已记录」：工具返回的文本（路径、页数、尺寸）照常进会话日志；图片字节本身进不进
  模型请求是 6.2 的事，6.2 必须让 `Read` 返回的图像块以对象库定位符记进日志——在 6.2 那边落实，
  这里只记依赖。

## 六、降级

| 状态 | 判据 | 模型侧 | 用户侧 |
| --- | --- | --- | --- |
| 可用 | 探测到 + 版本达标 + 沙箱可用 | 工具在表上 | 卡片「已启用」，可选显示 LibreOffice 版本 |
| 未安装 | 探测不到 | **工具不装**，提示词一个字都不提（「文本条件与事实同条件」：没有工具就没有关于它的话） | 卡片「需要 LibreOffice」+ 一句可行动的说明与官方下载入口；装完无需重启 |
| 配置路径无效 | `sofficePath` 给了但不可执行 | 工具不装 | 卡片指出是哪个路径、怎么改 |
| 版本过低 / 受限环境跑不起来 | `--version` 不达标 / spike S3 的那一档 | 工具不装 | 卡片说明原因与下一步 |
| 单次失败 | 超时、文档损坏、超页数上限 | 工具返回失败，原因 + 下一步（三段式），不建议原样重试 | 无 |

桌面预览侧：未安装时 `libreoffice-pdf@1` 根本不注册，界面沿用现有降级；现有那句
「当前宿主未配置受限的 Office 预览转换器，请在系统应用中打开此文件。」是给开发者看的措辞，
借这次改成面向用户的说法（指向安装 LibreOffice），过 `rules/user-facing-copy.md`。

**不给模型写「没有 LibreOffice 时怎么办」的提示词。** 用户问「帮我看看这页」而工具不在时，模型会
如实说看不到渲染图；让用户知道怎么补的是卡片，不是每轮都发的系统提示词。

## 七、工具契约（`render_document`）

- 入参：`path`（工作区内文件，过 `guardReadPath` 与工作区边界）、`pages`（可选，形如
  `"1,3-5"`，缺省全部，单次上限 20 页）、`longEdge`（可选，缺省 1568，上限 2048）。
- 支持：pdf、doc/docx、ppt/pptx、xls/xlsx、odt/odp/ods（格式表在共享库，不进工具描述以外的地方）。
- 出参文本：总页数、每页一行「页码 → 路径（宽×高）」；超出上限的页数如实说「只渲染了前 N 页，
  其余用 pages 再取」。
- 描述只写现状与动作（prompt-hygiene design §一）：渲染成图片用于核对版面；改完再渲染改过的页；
  渲染图不等于 PowerPoint 中的效果。不写理由、不写内部词，过 `topos/no-internal-jargon-in-model-text`。
- 只读类工具：不过 `guardWriteMode`（它不写工作区）。
- 新插件有模型可见文本 → 按 `CLAUDE.md` 新立一份领域无关跳闸用例（词表从既有几份搬），且
  `CLAUDE.md` 那张表加一行。注意：插件包**本来就要说**文档格式名，禁词表要按「宿主业务概念」
  而不是「文件格式」来判；`pptx` 在 host 那份是对格式适配器豁免的——新插件的那份同样只对格式表
  所在文件豁免，并在用例里写明理由。

## 八、测试策略

- **没有 LibreOffice 的机器（含本机、所有钩子）全部能跑**：
  - 共享库：`locateSoffice` 注入假的文件系统探针与平台/环境，逐条覆盖 §3.1 的五档与优先级、
    「显式配置无效时不回退」；转换器注入假 `ProcessRunner` 与假 `SandboxSeam`，断言 argv 结构
    （`--headless`、`--convert-to pdf`、`-env:UserInstallation` 指进作业目录）、策略
    （`read-only` + 作业目录为唯一额外可写根）、超时与非零退出的处理、作业目录清理、串行队列；
    `confine` 抛 `SandboxUnavailableError` 时不起进程。
  - 光栅化：仓库内放一份几页的小 PDF 夹具（用 `@topos/document-render` 自己的测试脚本生成或
    手写最小 PDF），断言页数、尺寸、PNG 魔数——wasm 是纯 JS 环境可跑的，不需要 LibreOffice。
  - 插件：注入假 `DocumentRenderAccess`，覆盖：资源缺失 → 空工具表；`status` 不可用 → 空工具表；
    页码解析与上限；越界路径拒绝；失败三段式；不调 `guardWriteMode`。
  - 接线（Wire）：host —— `startDaemon` 在探测器报可用时注册 `libreoffice-pdf@1`、报不可用时不注册
    （替换 `test/office-preview-wire.test.ts` 那种「手传假转换器」的形态，改为「注入探测结果」，
    否则测的仍是测试自己传进去的东西）；插件拿到的平台资源与预览用的是**同一个实例**（对象身份
    断言）。CLI —— 同一份平台资源交到插件；领域无关禁词表照旧全绿。
  - `Read` 能读回工具返回的缓存路径（§五 第 3 条）。
- **真转换用例只在本机有 `soffice` 时跑**：`describe.runIf(sofficeFound)`，探测用同一个
  `locateSoffice`；夹具是一份两页的 docx（不放 pptx 进 host/cli 包，放在共享库的 `test/` 下）。
  跳过时打印一行原因，不算通过也不算失败。**没有 CI**（`CLAUDE.md` 已知欠账），所以这条用例
  只在装了 LibreOffice 的开发机上有意义——要在 tasks 的验收里写明「在哪台机器、哪个版本上跑过」。
- 变异检验至少四处：探测优先级、沙箱策略里的额外可写根、缺资源时的空工具表、预览与工具共用
  同一实例。

## 九、待 spike（实现前先做，结论回填本文）

- **S1 探测与版本**：三平台的安装路径与 Windows 注册表键；`soffice.com` 与 `soffice.exe` 在无头
  转换时的等待行为；最低可用版本；`--version` 输出格式。
- **S2 光栅化库**：PDFium wasm 的具体发行包、许可证、体积（进 sidecar 后安装包增量）、对
  LibreOffice 产出 PDF（嵌入中日韩子集字体）的渲染正确性、单页耗时。不达标的备选：每页一次
  `soffice` 的 PDF→PNG（慢，作为保底）。
- **S3 受限执行**：Seatbelt / bwrap / Landlock / Windows ACL 四个后端下 `soffice` 在 §五 策略里
  能否完成转换；外链资源是否触网与关闭方法；首次启动（新用户目录）耗时。
- **S4 字体**：Windows / Linux 缺中日韩字体时的表现（豆腐块还是替换），是否需要在工具结果里
  如实提示「本机缺字体，渲染图与实际可能不同」。

## 十、需要裁决的点

1. **LibreOffice 来源**：推荐 (a) 探测本机已装；(c) 按需下载列为后续；(b) 否决。
2. **包归属**：推荐方案 A（新共享库 + `plugin-node-api` 平台资源 + 新插件），代价是多两个包。
   可接受的缩水版：第一版只做桌面端（跳过 CLI 那一格的接线），共享库与插件形态不变。
3. **页图落点**：推荐 `<home>` 下的内容寻址缓存，而不是工作区（任务原提示写的是「工作区内 PNG」）。
4. **与 6.2 的先后**：没有 6.2，`render_document` 的产出只能交给 `image_describe`（慢链路），
   §2.3 的问题只解决一半。建议 6.2 与本 change 并行，验收以两者都落地为准。
5. 工具名 `render_document`（而非 `office_render`）。
