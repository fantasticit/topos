# @topos/plugin-document-render — 文档渲染

将工作区中的 PDF 与 Office 文档逐页渲染为 PNG 图片，供 agent 核对版面，并为文件预览提供 Office 文档到 PDF 的转换。Office 文档先由本机 LibreOffice（`soffice`）在受限环境中转换，再逐页光栅化；转换不修改原文件，也不更新文档中的外部链接与字段。渲染器由插件自建，运行装配、就绪自报与配置页共用同一个实例。

## 能力

- **工具**：`render_document` — 把工作区内文档按页渲染成 PNG，返回总页数与每页图片的路径、尺寸。参数：`path`（必填，工作区内路径）、`pages`（如 `"1,3-5"`，缺省从第 1 页起）、`longEdge`（图片长边像素，256–2048，缺省 1568）。单次最多 20 页。只读工具：页图写在数据根的缓存目录，不写工作区。
- **控制方法（control）**：
  - `document-render.settings.read` — 读取已配置的 LibreOffice 路径、路径问题、渲染器状态与最低版本。
  - `document-render.settings.save` — 保存或清空 LibreOffice 可执行文件路径；路径不是绝对路径或不可执行时拒绝写入。保存后丢弃探测缓存。
  - `document-render.settings.redetect` — 丢弃探测缓存后重读状态。
  - `document-render.readiness` — 就绪自报（manifest `declares.readiness.status`），不可用时返回 `ready: false` 及面向用户的原因。
- **界面（surface）**：`document-render-settings`，slot `settings`，`settingsPlacement: plugin`，`layout: page`。分两节：「LibreOffice」（状态、下载页入口、重新检测）与「安装位置」（自定义路径，留空即自动查找）。
- **预览提供方**：`document-render`（`document-render@1`），把受支持的文档转换为 PDF 供文件预览使用；转换结果超过 200 MiB 时失败；每个进程上下文最多缓存 32 份预览。
- **运行贡献**：`document-render` — 每次运行询问渲染器状态，不可用时不装配 `render_document`，工具表中不出现该工具。插件不贡献提示词节。
- **后台服务**：`document-render-warmup` — 进程启动时预先探测一次渲染器状态，失败不影响后续就绪查询。
- **存储维护**：`local-cache` — 只读计量「文档预览缓存」的占用；该缓存由本机多个用户共享，不提供手动清理。

## 启用与依赖

- 能力键 `document-render`，`defaultEnabled: true`。
- 发行：出现在 `cli` 与 `desktop` 两个 profile，均为 `removable: false`，无 `nativeCapabilities`。
- 无 `requires`、无插件依赖、无 `modelSlots`。
- 本机依赖 LibreOffice，最低版本 26.2；未安装、路径无效、版本过低或无法启动时，`render_document` 不出现在工具表中，就绪自报把原因显示在「插件」页卡片上。

## 配置

LibreOffice 路径保存在用户级 `config.json` 的 `extensions["topos.document-render"].sofficePath`，通过「插件」页中本插件的配置页编辑。未配置时自动查找常见安装位置；显式配置的路径无效时，渲染器不会改用其他位置。清空路径即删除该项（命名空间为空时一并删除）。

## 限制与注意事项

以下摘自 `openspec/changes/topos-office-render/tasks.md`「已知口子」：

- `soffice` 的沙箱只限制写入，读取整个文件系统不受限；外链、字段更新、OLE/DDE 与宏的关闭依赖预置配置，不是强制网络边界。
- PDFium 及其内含组件的许可证文本尚未随安装包分发。
- 发布后第一次打开 Office 产物可能仍是降级态（预览在后台生成），需要重新打开；没有「预览就绪」推送。
- 渲染图与 PowerPoint / Keynote 的实际效果不保证一致，本机缺字体时差异更大；未嵌入中日韩字体的 PDF 会缺字。
- Windows 注册表探测未实现；四个沙箱后端下的真实转换、外链是否触网与首启耗时尚待真机验证。
- 渲染器状态缓存 30 秒；配置页的「重新检测」与保存会立即丢弃缓存。
- 首次探测超过 3 秒时，那一次「插件」页卡片不显示缺口。

## 开发

- 构建：`pnpm -F @topos/plugin-document-render build`（`tsc`、复制界面样式，再分别构建独立与嵌入两种设置界面）
- 测试：`pnpm -F @topos/plugin-document-render test`
- 相关设计裁决：
  - `openspec/changes/topos-office-render/`
  - `openspec/changes/topos-plugin-readiness-status/`
