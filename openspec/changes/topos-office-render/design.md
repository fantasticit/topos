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

| 宿主                                               | 今天                                                                                    | 能不能拿到                                                                                                                                                                       |
| -------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 桌面（Tauri 壳 + `topos-host` sidecar，自带 Node） | 不探测、不分发                                                                          | 只能靠本机已装。**壳从 Finder/Dock 启动时 macOS 给的 `PATH` 是 `/usr/bin:/bin:/usr/sbin:/sbin`**，Homebrew 与 `/Applications/LibreOffice.app` 都不在上面，只查 `PATH` 必然找不到 |
| 命令行（用户终端里的 Node）                        | 不探测                                                                                  | 继承用户 shell 的 `PATH`，Linux 发行版装的 `soffice` 一般能找到；macOS 的 `.app` 仍不在 `PATH` 上                                                                                |
| 模型经 `Bash` 自己调                               | 第三方技能（`topos-experts` 的 pptx 技能、`topos-skills` 的 minimax-docx/xlsx）都这么写 | 沙箱环境表是空的（`run-driver.ts` 的技能安装注释记着 `$HOME` 为空、`PATH` 里没有 git/npx），实际跑不通；且不受我们控制                                                           |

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

|               | (a) 探测本机已装         | (b) 随安装包分发                                                                                                                                                    | (c) 首次使用时按需下载                                                                                                           |
| ------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 体积          | 0                        | 每个切包 +285 MB（macOS arm64 dmg）/ +295 MB（macOS x64）/ +358 MB（Windows msi）/ +210 MB（Linux deb tar），解开后近 1 GB 量级；当前包约 100 MB 量级，**变成四倍** | 安装包 0；首次用时下同样体积                                                                                                     |
| 签名 / 平台料 | 无                       | 每个切包一份目标平台的 LibreOffice，第四样「必须换成目标平台的料」；macOS 要对嵌套 .app 重签并逐个补豁免，§1.3 那类 133 死法风险成倍                                | 下载物不进我们的签名链；macOS 落地后有 quarantine 属性，要处理（不在包内，不触发重签问题）                                       |
| 校验          | 不适用（用户自己装的）   | 构建期                                                                                                                                                              | TDF 发布页每个包都有 `.sha256` 与 `.asc`（2026-10-15 实测 26.8.1 存在）；我们**在清单里钉死 sha256**，不信运行时下载到的校验文件 |
| 离线 / 内网   | 可用                     | 可用                                                                                                                                                                | 首次必须联网；企业内网、国内访问 TDF 镜像慢都是现实问题                                                                          |
| 版本控制      | 不受控，要做最低版本检查 | 完全受控                                                                                                                                                            | 受控                                                                                                                             |
| 许可          | 无                       | MPL-2.0，可再分发，要附源码获取说明                                                                                                                                 | 同左（我们只是代下）                                                                                                             |
| 解包          | 无                       | 构建期                                                                                                                                                              | macOS `hdiutil attach` 拷 `.app`；Windows `msiexec /a` 管理员解包（不安装、不写注册表）；Linux deb 解包。三套平台代码 + 失败恢复 |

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

- **A（第一版采用；平台资源一节已于 §十三 撤回，改为插件自建渲染器）：共享库 + 平台资源 + 插件。**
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

| 状态                        | 判据                                   | 模型侧                                                                                 | 用户侧                                                                 |
| --------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 可用                        | 探测到 + 版本达标 + 沙箱可用           | 工具在表上                                                                             | 卡片「已启用」，可选显示 LibreOffice 版本                              |
| 未安装                      | 探测不到                               | **工具不装**，提示词一个字都不提（「文本条件与事实同条件」：没有工具就没有关于它的话） | 卡片「需要 LibreOffice」+ 一句可行动的说明与官方下载入口；装完无需重启 |
| 配置路径无效                | `sofficePath` 给了但不可执行           | 工具不装                                                                               | 卡片指出是哪个路径、怎么改                                             |
| 版本过低 / 受限环境跑不起来 | `--version` 不达标 / spike S3 的那一档 | 工具不装                                                                               | 卡片说明原因与下一步                                                   |
| 单次失败                    | 超时、文档损坏、超页数上限             | 工具返回失败，原因 + 下一步（三段式），不建议原样重试                                  | 无                                                                     |

桌面预览侧：未安装时 `libreoffice-pdf@1` 根本不注册，界面沿用现有降级；现有那句
「当前宿主未配置受限的 Office 预览转换器，请在系统应用中打开此文件。」是给开发者看的措辞，
借这次改成面向用户的说法（指向安装 LibreOffice），过 `control/rules/user-facing-copy.md`。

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

## 九、spike 结论（2026-10-15，实现代理回填）

本机（macOS 26 arm64）**没有 LibreOffice，按要求不安装**。下面每条标明「已实测」「据文档 / 代码核实」
或「待真机验证」；后者在实现里一律走注入可测的那一半，真跑 `soffice` 的用例 `describe.runIf(sofficeFound)`。

### S1 探测与版本

- **路径表**（据各平台安装器的缺省落点核实，未实机）：macOS
  `/Applications/LibreOffice.app/Contents/MacOS/soffice`、`~/Applications/…` 同形；Homebrew cask 装的也是
  这个 `.app`，并把 `soffice` 链进 `/opt/homebrew/bin`（Intel 为 `/usr/local/bin`）——两条都在探测表上。
  Linux：发行版包 `/usr/lib/libreoffice/program/soffice`，TDF 官方 deb/rpm `/opt/libreoffice<版本>/program/soffice`，
  snap `/snap/bin/libreoffice`。Windows：`%ProgramFiles%\LibreOffice\program\`、`%ProgramFiles(x86)%\…`。
- **Windows 用 `soffice.com` 优先、退 `soffice.exe`**：前者是控制台入口，会等到转换结束并把 `--version`
  打到标准输出；后者是 GUI 子系统程序，标准输出拿不到。**待真机验证**（等待行为与输出两件事都要在
  Windows 上实测一次）。
- **注册表 `HKLM\SOFTWARE\LibreOffice\UNO\InstallPath` 第一版不做**：缺省安装都落在 Program Files，
  自定义落点有显式配置一档兜底；多一次 `reg query` 子进程换来的只是少数人省一次配置。列入后续。
- **`--version` 输出形如 `LibreOffice 24.8.4.2 bcf2f6d…`**（新版本号是「年.月」，旧版是 `7.6.4.1`）；
  解析取前两段数字。**最低版本 = TDF 当前仍在维护的最老主线**（评审裁决，取代初版的 7.0）：
  据 TDF Wiki「ReleasePlan」（2026-10-15 读取），25.8 已于 2026-06-12 停止维护、26.2 维护至
  2026-11-30，故门槛取 **26.2**。代价如实记下：发行版自带的 7.x（Debian 12、Ubuntu 22.04）会被判为
  版本过低，卡片给出「从官网安装 26.2 或更高版本」的下一步；主线到期要跟着抬（`version.ts` 注释）。
  输出解析不出版本号时按「无法运行」降级，不猜。
- **`--version` 也穿沙箱**：它是本功能第一次真起 `soffice`，与转换走同一条受限路径，顺带就是
  「受限环境里起得来吗」的探针（见 S3）——不另开一条不受限的子进程路径。**它不排进转换的串行队列**
  （评审 1）：状态探测排在一份 120 秒的转换后面，卡片与运行装配就会跟着卡住。

### S2 光栅化库（已实测）

- **选 `@hyzyla/pdfium@2.1.13`**（MIT；内嵌的 PDFium wasm 构建自 Google PDFium，BSD-3-Clause / Apache-2.0）。
  零运行时依赖；Node 入口按 `import.meta.url` 读同包的 `dist/pdfium.wasm`，因此照现有 sidecar「原样铺包树」
  的做法就能带上，不涉及任何按三元组取的原生料（`native-binary-gate` 只认 Mach-O / PE / ELF，wasm 不在其列）。
  `3.0.0` 发布于 2026-10-10，**不满两周，不用**。备选 `@embedpdf/pdfium@2.15.1`（MIT，wasm 4.6 MB）未深测。
- **体积**：包解开 12 MB（wasm 3.99 MB + 一份 base64 副本 5.3 MB + 浏览器 / worker 入口），整包 gzip 后
  4.9 MB——这就是安装包的增量量级。
- **中日韩字形**：用 `cupsfilter` 现生成一份两页、嵌入 PingFang SC / Apple SD Gothic Neo 子集字体的 PDF，
  渲染出的字形正确（目视核对过截图）。LibreOffice 导出 PDF 缺省嵌入字体，所以本管线的输入都属于这一类；
  **用户直接给的、未嵌入中日韩字体的 PDF 会缺字**（wasm 里的 PDFium 够不着系统字体）——记入已知口子。
- **耗时**：库初始化 16 ms；Letter 页面按长边 1568 渲成位图 3–9 ms/页。PNG 编码（`node:zlib`）另计，
  在共享库的用例里量。
- 输出是 **BGRA**，转 RGBA 后交 `encodePng`。

### S3 受限执行（据代码核实；真机部分待验证）

- **Seatbelt**（`core/src/exec/backends/seatbelt.ts`）的基线是 `(allow default)` + `(deny file-write*)` +
  可写根白名单：读、执行、mach 与 IPC 全放行，只收写。`soffice` 已知的写入点逐条落到作业目录：用户配置
  （`-env:UserInstallation`）、`TMPDIR`、`HOME`。`~/Library/Saved Application State` 由 `--norestore` 与无头
  模式避开、CoreText 字体缓存经 `fontd` 走 IPC——**这两条是推断，待真机验证**。
- **bwrap / Landlock**：只读绑定根 + 作业目录可写；fontconfig 缓存跟着 `HOME` 进作业目录。**待真机验证。**
- **Windows ACL 后端**：**待真机验证。**
- **跑不起来就是降级档**：版本探针在受限环境里失败（含 `SandboxUnavailableError`）时，状态就是
  「无法在受限环境中运行」，工具不装、卡片说明原因；**不放开沙箱**。
- **网络**：沙箱接缝不管网络。每次转换的新用户目录里预置一份 `registrymodifications.xcu`：
  `BlockUntrustedRefererLinks=true`（不拉取文档里的外链资源）、`MacroSecurityLevel=3` 与
  `DisableMacrosExecution=true`（不执行宏）。LibreOffice 不认识的键会被忽略，所以预置无害；**是否真的
  挡住外链请求，待真机抓包验证**——在那之前它仍记在已知口子里，不是强制边界。
- **首次启动耗时**：每次转换都是新用户目录，首启要建配置，预计数秒。**待真机测量**；若不可接受，
  改为进程级复用一份用户目录（串行队列已保证同一时刻只有一个 `soffice` 在用它）。

### S4 缺字体（推断；待真机验证）

- LibreOffice 缺字体时走自身替换表 + fontconfig 回退；回退字体里也没有字形时出豆腐块。导出的 PDF 嵌入的是
  **它实际用的字体**，所以光栅化出来的图如实反映 LibreOffice 的排版结果，偏差来自 LibreOffice 那一步，
  不来自光栅化。
- **第一版不在工具结果里提示「缺字体」**：没有可靠信号（要解析 LibreOffice 的警告输出或比对 PDF 字体表），
  写一句「可能缺字体」的固定提示等于每次都说、等于不说。工具描述已写明「渲染图与实际效果可能不同」。
  Windows / Linux 缺中日韩字体时的实际表现**待真机验证**。

## 十、需要裁决的点

1. **LibreOffice 来源**：推荐 (a) 探测本机已装；(c) 按需下载列为后续；(b) 否决。
2. **包归属**：推荐方案 A（新共享库 + `plugin-node-api` 平台资源 + 新插件），代价是多两个包。
   可接受的缩水版：第一版只做桌面端（跳过 CLI 那一格的接线），共享库与插件形态不变。
3. **页图落点**：推荐 `<home>` 下的内容寻址缓存，而不是工作区（任务原提示写的是「工作区内 PNG」）。
4. **与 6.2 的先后**：没有 6.2，`render_document` 的产出只能交给 `image_describe`（慢链路），
   §2.3 的问题只解决一半。建议 6.2 与本 change 并行，验收以两者都落地为准。
5. 工具名 `render_document`（而非 `office_render`）。

### 裁决（2026-10-15，用户已裁）

1. **LibreOffice 来源**：只做 (a) 探测本机已装；(c) 按需下载列入后续；(b) 否决。
2. **包归属**：方案 A——共享库 `@topos/document-render` + 平台资源 `DocumentRenderAccess`
   （`@topos/plugin-node-api`，经 `platformNeeds.documentRender` 申请）+ 新插件
   `@topos/plugin-document-render`；两个组合根各具体化一个实例，桌面端同一实例喂 `officePreview.convert`。
3. **页图落点**：`<home>/cache/document-render/<pdf-sha256>/<longEdge>/page-<n>.png`，不进工作区；
   「`Read` 读得到它」由用例钉住。
4. **与 6.2 的关系**：主模型看图由并行切片 `feat/image-fast-path` 负责（`Read` 对多模态主模型返回图像块）；
   本 change 不碰 `Read`，工具结果只返回页图路径列表与页数。
5. **工具名** `render_document`。

## 十一、实施中与原设计不同之处（实现代理记录）

- **平台资源的 `render` 收字节，不收路径。** 原设计是 `render({ path, … })`。改为
  `render({ name, bytes, pages, longEdge, signal })`：读工作区文件这一步留在工具里、走
  `guardConfinedReadPath` + `ToolContext.fs`（与 `image_describe` 同一道闸），渲染器因此不认识任何工作区，
  桌面预览（没有运行上下文）也能用同一个接口。
- **PDF 缓存落在渲染器自己的缓存目录**（`<home>/cache/document-render/pdf/<源摘要>@<版本>.pdf`），
  不进对象库。共享靠的是**同一个渲染器实例**：预览先转过的文件，工具再要时命中同一份缓存，反之亦然；
  预览那一侧仍照旧把 PDF 经 `input.write` 写进对象库，供界面取。
- **`libreoffice-pdf@1` 只要组合根配了渲染器就注册**，不再按启动时的探测结果决定注册与否。
  未安装 / 不可用时它的 `generate` 抛一句面向用户的原因，预览接缝记为 `provider-failed`，资料库回退原件。
  理由：§三 承诺「装完无需重启」，而「启动时没探到就不注册」意味着装完必须重启后台服务才有预览。
- **配置键**：用户级 `config.json` 的 `extensions["topos.document-render"].sofficePath`
  （与插件运行时命名空间同形，`topos.mcp` 先例），而不是 `topos.documentRender`。
- **（已撤回，见 §十三：改为插件经 `declares.readiness` 自报）卡片状态走通用通道**：宿主的 `plugin.list` 对「运行贡献声明了 `platformNeeds.documentRender`」的插件，
  在平台资源不可用时把渲染器给出的原因填进既有的 `needsConfig`；界面复用「已启用，但……」那一行，
  宿主与界面都不认识这个插件的 id。

## 十二、界面初稿（v2，2026-10-16，状态：**已经用户确认**）

**v2（2026-10-16）**：用户确认初稿；相对 v1 只改版本门槛文案（7.0 → 26.2，示例「25.8 低于 26.2」）。v1 图与 `document-render-v1.html` 保留作历史。

设计源：`assets/document-render-v2.html`（`assets/render-document-render.mjs` 用无头 Chrome 截图，
`PLAYWRIGHT_MODULE` 指向仓内 playwright）。图中路径与版本号均为示例值，不是任何真实机器的信息。

### S-DR-01 「插件」页卡片的四种状态

![S-DR-01 插件卡片四种状态（亮）](assets/ux-document-render-v2-list-light.png)
![S-DR-01 插件卡片四种状态（暗）](assets/ux-document-render-v2-list-dark.png)

- 同一张卡片同一时刻只呈现一种状态；图中虚线胶囊是初稿标注，实现中不出现。
- **状态判据只有一处**：宿主 `plugin.list` 的 `needsConfig`（由渲染器 `status()` 给出原因）。缺省的
  「可用」态不摆任何标记（`ux-design-principles` 1.3）；不可用的三档都落在卡片既有的
  「已启用，但……」那一行，**颜色之外靠文字本身区分**，每句都是「发生了什么 + 下一步」，并写明
  「无需重启应用」。
- 「无法运行」合并版本过低与受限环境里起不来两种原因，句子各自写原因（图中示例为版本过低）。

### S-DR-01 最低支持线预发布版提示（2026-10-17，用户已确认初稿）

![S-DR-01 预发布版提示（亮）](assets/ux-document-render-v2.1-prerelease-light.png)
![S-DR-01 预发布版提示（暗）](assets/ux-document-render-v2.1-prerelease-dark.png)

设计源：`assets/document-render-v2.html` 与 `assets/render-soffice-prerelease-draft.mjs`。
只替换既有「已启用，但……」状态行中的文字，不改卡片结构、动作或交互；图里只保留
一张卡片，因为真实界面同一时刻只呈现一种状态。拟用文字：

> 已安装的 LibreOffice（26.2.0.0.beta1）尚未达到 26.2 正式版要求，渲染文档的功能不会出现。请从 LibreOffice 官网下载并安装 26.2 正式版或更高版本，安装完成后无需重启应用。

平台在卡片前加既有的「已启用，但」。该文案只用于处在最低支持线 26.2 的开发或预发布版；
较旧的正式版仍沿用 v2 的版本过低说明。用户已于 2026-10-17 确认此亮暗初稿，
实现只改插件自报的状态文案，不改页面组件。

### S-DR-02 开发版版本数据示意（2026-10-17）

![S-DR-02 开发版版本数据（亮）](assets/ux-document-render-v2.1-dev-light.png)
![S-DR-02 开发版版本数据（暗）](assets/ux-document-render-v2.1-dev-dark.png)

设计源：`assets/document-render-v2.html` 与 `assets/render-soffice-dev-draft.mjs`。这两张图只把
2026-10-16 已获用户确认的 v2 可用态中的动态版本值换成 `26.8.0.0.alpha0`，路径也是示例；
**不是新增 UI 方案，也不声称这两张图已获用户确认**。现有 S-DR-02 组件本来就显示
`status.version` 和实际执行文件路径；本次仅修正版本解析与状态数据，不改页面组件、交互、
文案模板、权限或动效。就绪自报和配置页读取同一个渲染器状态。亮暗主题、窄窗口换行、键盘
焦点、加载/失败状态、保存/清空/返回/重新检测，均沿用 v2 既有约定。

### S-DR-02 「配置」二级页（已实现为插件自有 surface，见 §十三、tasks 8.6）

![S-DR-02 未安装（亮）](assets/ux-document-render-v2-sub-missing-light.png)
![S-DR-02 未安装（暗）](assets/ux-document-render-v2-sub-missing-dark.png)
![S-DR-02 路径无效（亮）](assets/ux-document-render-v2-sub-invalid-light.png)
![S-DR-02 可用（亮）](assets/ux-document-render-v2-sub-ok-light.png)
![S-DR-02 窄窗口（亮）](assets/ux-document-render-v2-narrow-light.png)

- 入口：卡片上的「配置」按钮（沿用 `topos-plugin-config-subpage` v1 的二级页框架与返回路径）。
- 「LibreOffice」一节：状态块（图标 + 文字，不只靠颜色）+ 主操作「前往 LibreOffice 下载页」（系统浏览器
  打开官网下载页）+「重新检测」（清掉探测缓存后重读状态）。可用态只显示版本与落点，不给操作。
- 「安装位置」一节：「LibreOffice 路径」单行输入，留空即自动查找；「保存」写用户级 `config.json` 的
  `extensions["topos.document-render"].sofficePath`，「清空」删除该键。路径无效时输入框描边 + 行内
  错误文字，且明确「没有改用其他位置」。
- 取消与返回：左上「‹ 插件」回列表，未保存的输入丢弃，不弹确认（非破坏性）。
- 键盘：Tab 顺序 = 主操作 → 重新检测 → 路径输入 → 保存 → 清空；Esc 不关闭整页（与既有二级页一致）。

### S-DR-03 文件预览的降级说明

![S-DR-03 预览降级（亮）](assets/ux-document-render-v2-preview-light.png)
![S-DR-03 预览降级（暗）](assets/ux-document-render-v2-preview-dark.png)

- 现状：Office 文件预览不可用时一律显示「XX 文件无法在此预览。请将它下载到本地……」，用户不知道装上
  LibreOffice 就能看。
- 变更后：仅当原因是「LibreOffice 不可用」时换成右图的说法；其余失败原因（文件过大、转换失败）仍是左图。
  这需要宿主把预览失败的**类别**交给界面（今天资料库在 `provider-failed` 时静默回退原件、原因丢失），
  属于界面实现的一部分，见 tasks 6.2。
- 同一句话不在两处重复：卡片说「插件为什么不可用」，预览说「这个文件为什么看不了」，下一步都指向安装，
  但措辞各自针对当前位置。

### 验收映射

| 屏幕    | 行为场景                                          | 主题    | 窄窗口           | 键盘 / 焦点  |
| ------- | ------------------------------------------------- | ------- | ---------------- | ------------ |
| S-DR-01 | 渲染器 `status()` 四档 → `needsConfig` 有无与内容 | 亮 / 暗 | 沿用卡片既有折行 | 无新增焦点   |
| S-DR-02 | 下载页、重新检测、保存 / 清空路径                 | 亮 / 暗 | 430 宽单列       | Tab 顺序如上 |
| S-DR-03 | 预览失败类别 = LibreOffice 不可用                 | 亮 / 暗 | 沿用预览面       | 无新增焦点   |

### 评审后的裁决与修订（2026-10-15，独立评审）

- **状态探测不被转换卡住**：版本探针单开、不排队；`status()` 过期时先返回旧值、后台刷新
  （stale-while-revalidate），只有从未探测过（或 `refresh()` 之后）才等待。
- **（已撤回，见 §十三）Office 预览跟随「文档渲染」插件的启用状态**：判据与 run-wiring 交资源、`plugin.list` 填
  `needsConfig` 同一个——「最终启用的插件里有人申请了 `platformNeeds.documentRender`」。插件页停用即
  不在预览路径上起 `soffice`。宿主不认识插件 id（`document-render-gate.ts`）。
- **预览转换不阻塞发布**：读过 `topos-plugin-artifact/src/library/announce.ts`——`publish` 落库后
  同步 `await seam.preview(artifact)` 再发事件，改它要动产物插件的事件时序。侵入最小的做法在宿主侧：
  Office 提供方先看渲染器缓存（`peekPdf`），命中就答 PDF；未命中则**立即答「预览正在生成」**（预览接缝
  记为 `provider-failed`，发布照常带元数据宣告）、后台转换；转好的 PDF 进缓存，下一次打开资料库里的
  这件产物时命中。代价：**第一次打开**一份刚发布的 Office 文件可能仍看到降级态，要重新打开一次；
  「预览就绪后主动推送更新」需要产物插件新增事件，不在本 change 内。
- **转换输入按媒体类型补扩展名**：资料库里的产物名可以没有扩展名，LibreOffice 按扩展名选导入过滤器。
- **链接与活动内容**：新用户目录预置 Writer / Calc 链接更新「从不」（两个组件的枚举值不同，已对过
  `Writer.xcs` / `Calc.xcs`）、Writer 载入时不更新字段（`INCLUDETEXT` 一类）、`DisableActiveContent`
  （OLE / DDE）、宏全停、`BlockUntrustedRefererLinks`。仍不是强制边界（见 tasks 已知口子）。
  插件卡片的说明如实写「可读取本机文件、不能写入；外部链接与字段不会被更新」。
- **对 `soffice` 拒读凭证目录：没做**。core 的 `SandboxPolicy` 只有可写根与拒写根，没有「拒读」这一档；
  要加得同时改 Seatbelt / bwrap / Landlock / Windows ACL 四个后端的策略生成，不是低成本改动，记口子。
- **（已撤回，见 §十三：渲染器由插件自建，不再有交接面）交给插件的是收窄视图**（`documentRenderAccessOf`）：只露 `status` / `supports` / `render`，
  `status()` 不带可执行文件路径与版本。**这不是信任边界**（同进程、同信任级），只为依赖面干净。
- **用户配置读不出来**（I/O 或权限）时报「配置无法读取」并给出文件位置，**不回退自动查找**；
  内容损坏的 `config.json` 由 core 的 `readSystemConfig` 隔离并按空配置处理，那一档不在本包裁决。
  显式路径必须是绝对路径。「路径无效」那句在 S-DR-02 落地前说出确切的配置文件位置与那一项的名字。
- **模型可见文本**：描述只写能力与返回；回执按失败类别给下一步（不可用 / 起不来：不重试、如实告诉
  用户；超时：少要几页；取消：不说话；其余：原因 + 重试无用），不转述给用户看的那句；成功回执的
  下一步「用 Read 查看页图」只写在回执这一处，装了 `image_describe` 时再给它作退路。
- **缓存回收**：最近 10 分钟内写过 / 用过的条目不删；只 stat 摘要目录这一层，大小取 `meta.json`
  里累加的字节数，不递归 stat 每张页图。原子写的临时名用 `randomUUID()`。

## 十三、平台侧重做（2026-10-16，独立审计后）

### 越界点

独立审计按 `topos-unified-plugin-boundary` 的零侵入判据（新平台原语须是「零插件时仍成立的平台职责」，
或「已有两个相互独立的真实生产消费者」）判定本 change 第一版的平台侧越界。名字起得中性，但每一处都只
服务文档渲染这一个插件：

| 位置                                | 第一版加了什么                                                                                                                                                                                    | 为什么越界                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `@topos/plugin-node-api`            | `DocumentRenderAccess`、`PluginRunContext.documentRender`、`platformNeeds.documentRender`                                                                                                         | 插件公共 API 里只有一个插件用的资源类型 |
| `@topos/plugin-runtime`             | `pluginRunNeedsDocumentRender` 与运行物化里的对应分支                                                                                                                                             | 同上，平台按一个插件的需求分支          |
| `@topos/host`                       | 启动时具体化渲染器、`document-render-gate.ts`、`plugin.list` 里 `documentRenderOwnersOf` / `DOCUMENT_RENDER_ABSENT` / `platformGap`、Office 预览随插件启用状态开关、`PREVIEW_DISABLED` 点了插件名 | 宿主认识了一个插件的资源与启用状态      |
| `@topos/cli`                        | `commands/document-render.ts` 与 `openProcess` 上的具体化                                                                                                                                         | 同上                                    |
| 两包 `package.json`                 | 依赖 `@topos/document-render`，dependency-audit 加白名单豁免                                                                                                                                      | 平台依赖了插件的实现库                  |
| `@topos/host` 的 `png-thumbnail.ts` | 挪进渲染库，宿主反向依赖它                                                                                                                                                                        | 平台自己的缩略图编解码被插件库「收编」  |

### 改法

1. **以上全部撤回到 main 原样**（`git diff <merge-base> -- packages/topos-{core,host,cli,app,plugin-node-api,plugin-runtime,plugin-contract,plugin-ui-api}`
   只剩下面第 3 条那个通用口子）。`png-thumbnail.ts` 与用例回到 `@topos/host`，`image-preview.ts` 恢复引用；
   渲染库里 `png.ts` 是自己那一份（插件需要就自己带，宿主不依赖它）。
2. **渲染器由插件自建**（`packages/topos-plugin-document-render/src/renderer-source.ts`）：渲染器要的四样主机
   事实——`runner`、`sandbox`、`docs`、`home` / `homedir`——平台早已经 `ProcessContext` 交给所有插件
   （运行贡献的 `context.workspace.process`，control 的 `context.runtime`；先例 `@topos/plugin-work` 的
   `runtime.ts` 直接用 `workspace.process.runner`）。插件每次激活新建一个「渲染器来源」，按进程上下文
   惰性造一个实例（`WeakMap`）；运行装配、就绪自报、配置页三个入口问的是同一个实例，状态缓存、转换队列、
   页图缓存只有一份，换代即丢。**不需要平台任何新口子。**
3. **卡片状态改为插件自报**：平台新增一个**通用**口子 `declares.readiness`（清单点名一个本插件的 control，
   答 `{ ready } | { ready: false, needsConfig }`），宿主在 `plugin.list` 里替启用中的插件问一次、并进既有的
   `needsConfig`。它不认识任何插件；消费者表与判据见 `openspec/changes/topos-plugin-readiness-status`
   （本插件是第一个，MCP、联网、外部 Agent 是下一批）。
4. **Office 预览退回 main 原样**：`office-preview.ts` 产线不传 `convert`（与本 change 之前一致），预览接缝
   不再跟插件启用状态走。要让 Office 预览用上这个渲染器，平台得先有「**插件贡献预览提供方**」的通用原语
   （插件把一个预览提供方注册进 `preview.seam`，宿主不认识它）——另立项，不在本 change 内。S-DR-03
   预览降级说明随之推迟。
5. **配置二级页用插件自己的 surface**：`slot: settings` + `settingsPlacement: plugin`（平台据此在卡片上出
   「配置」），「读 / 保存路径 / 重新检测」是插件自己注册的 control；保存写用户级 `config.json` 的
   `extensions["topos.document-render"].sofficePath`（相对路径、不可执行的路径拒收、不落盘），落盘后丢掉
   渲染器的探测缓存。`@topos/app` 一行未改，`@topos/plugin-ui-api` 现有能力（`callControl`、
   `external.open`、`appearance.tokens`）够用。

### 裁决：`@topos/document-render` 保持独立包，只被插件依赖

并进插件包的好处是少一个包；否决理由是**插件的领域无关跳闸用例扫整棵 `src/`**（`AGENTS.md` 跳闸表那一行），
而格式表（扩展名、`soffice`）正是它要拦的词——并进来就得给格式表开豁免。保持独立包，格式知识只在库里，
插件 `src/` 继续零豁免。先例：`@topos/plugin-skill` → `@topos/skills`（插件的 `topos.runtimeDependencies`
点名库，发行目录随插件铺进 `plugin-catalog/node_modules`，PDFium 的 wasm 也在那里，sidecar 里没有）。

### 为什么

- 插件是独立的：平台的每一处知识都会在下一个插件出现时变成「再加一条分支」，而那正是插件化要消灭的。
- 第一版的「平台资源」路线的唯一收益是「预览与工具共用一个实例」。那个收益要的是一个通用原语（插件贡献
  预览提供方），而不是平台替一个插件具体化它的实现；先撤掉错的形态，再按通用形态把预览接回来。
- 代价：Office 预览在本 change 内仍然不可用（与 main 一致，没有退步）；第一次进入「插件」页时，若渲染器的
  首次探测超过 3 秒，卡片那一次不显示缺口（`topos-plugin-readiness-status` 已知口子）。
