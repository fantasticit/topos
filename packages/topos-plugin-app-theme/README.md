# @topos/plugin-app-theme — 应用主题

管理桌面客户端的主题包、主视觉（壁纸与背景媒体）和排版设置。用户在设置中的「外观」面板管理主题、壁纸、字体与动效；模型可以经工具查看、新建与切换主题、调整排版，每次切换主题或调整排版都须用户当场同意。主题与排版相互独立：换主题不会带走用户调过的字体与字号。

## 能力

- **工具**（4 个，均属延迟加载组 `app-theme`）
  - `theme_list` — 列出本机存有的桌面主题、当前生效的主题，以及当前字体与字号；读取失败的主题连同原因一并列出。
  - `theme_save` — 新建一套桌面主题并保存；保存不等于应用。同名主题已存在时失败，不覆盖。除色值外可给字体栈、圆角与语义色调；壁纸以工作区内路径给出。
  - `theme_apply` — 切换到某套主题（`id`，须取自 `theme_list`），或只切明暗（`scheme`：`light` / `dark`）。客户端内置样式不在可选范围内。
  - `theme_typography` — 调整排版与文字呈现：`font`、`typeSize`（10–32 像素整数）、`monoFont`、`codeSize`（10–20 像素整数）、`motion`（`system` / `reduce`）、`fontSmoothing`。
  - `theme_apply`、`theme_typography` 每次都需用户当场同意；用户拒绝时调用失败，并计入失败预算。`theme_save` 只保存不应用，不询问用户；它与另两个改动工具一样在只读运行中被拒绝。
- **控制方法（control）**（19 个）
  - 主题包：`theme.skin.save`、`theme.skin.list`、`theme.skin.reveal`、`theme.skin.remove`。
  - 背景媒体：`theme.media.list`、`theme.media.import`、`theme.media.select`、`theme.media.remove`、`theme.media.cancel`、`theme.media.status`、`theme.media.bundled.read`、`theme.media.configure`、`theme.media.reset`、`theme.media.read`、`theme.media.import-bytes`。
  - 分段传输：`theme.media.transfer.begin`、`theme.media.transfer.append`、`theme.media.transfer.finish`、`theme.media.transfer.cancel`。
- **界面（surface）**：`appearance-settings`（「外观」，描述「主题、壁纸、字体与动效」）— slot `settings`，`settingsPlacement: pane`，`settingsGroup: preferences`，`settingsOrder: 20`，嵌入式执行。
- **目录投影（catalogs）**：`installed-theme-library` → `appearance.theme-packs`；`background-media` → `appearance.background`。
- **后台服务**：`theme-directory-watch` — 监视主题目录，把一批文件系统变更合并（静默期 150 ms）后再通知界面刷新。
- 本插件不注册提示词节；工具说明即模型可见的全部指引。

## 启用与依赖

- 能力键 `app-theme`，`defaultEnabled: true`；部署方环境变量 `TOPOS_DESKTOP_THEME`（显式设置即锁定界面开关）。
- 发行：只出现在 `desktop` profile，`trusted: true`、`removable: false`，`nativeCapabilities` 为空；`cli` profile 不包含本插件。
- 无 `requires`、无 `dependencies`、无 `modelSlots`。
- 四个工具仅在宿主提供客户端外观读写能力且本次运行有提问应答通道时装配，否则不出现。

## 配置

- 主题包：用户级数据目录 `themes/`，每套主题为 `<主题目录>/<id>/`，内含一份 `theme.json` 及可选壁纸。
- 外观偏好（`scheme`、`font`、`typeSize`、`skinId`、`monoFont`、`codeSize`、`motion`、`fontSmoothing`）由宿主的客户端外观配置保存，本插件经平台提供的外观能力合并写入，只改本次涉及的项。
- 随包壁纸：10 张内置壁纸（标识形如 `bundled:<id>`）。

## 限制与注意事项

- 主题壁纸上限 6 MiB（`MAX_HERO_BYTES`）；背景视频上限 100 MiB（`MAX_VIDEO_BYTES`）。
- 直接写入主题目录、未通过结构校验或对比度门槛的主题不会出现在可用清单中，`theme_list` 会列出其拒绝原因。

## 开发

- 构建：`pnpm -F @topos/plugin-app-theme build`（含 surface 的两次 vite 构建）；测试：`pnpm -F @topos/plugin-app-theme test`
- 相关设计裁决：`openspec/changes/topos-app-theme-catalog-refinement/`、`openspec/changes/topos-wallpaper-overlay-controls/`、`openspec/changes/topos-theme-palette-expansion/`
