# S1a 主题角色映射

来源：v6 meyli.css、design.css、brand-v6.md 和用户品牌包。以下保留旧 token 名，其他切片消费语义角色，不复制色值。调色板真相为 `packages/topos-app/theme-palette.json`，通过既有生成器产生 palette.generated.css；antd 的 Surface 与 CSS 同步。

| 旧 token/用途                           | v6 角色                 | 亮色    | 暗色    |
| --------------------------------------- | ----------------------- | ------- | ------- |
| `--background`                          | 窗口/页面背景           | #f7f8f4 | #171d19 |
| `--card`                                | 内容面原色              | #ffffff | #202820 |
| `--foreground`                          | 正文                    | #202823 | #e6eae2 |
| `--subtle`、`--text-readable-secondary` | 辅助/弱文字             | #4f5b49 | #afbaa8 |
| `--muted`                               | 输入弱填充              | #eff2eb | #273128 |
| `--accent`、`--brand`                   | 主要操作/品牌强调       | #2e4939 | #c2d2ad |
| 新 `--on-accent`                        | 主色上的文字通道        | #fffdf6 | #1d291f |
| `--border`                              | 边界                    | #d8dfd1 | #374337 |
| `--sidebar-surface`                     | 独立导航面              | #f0f3ec | #141a16 |
| `--hover-bg`                            | 悬停承托                | #e8ede3 | #303d31 |
| `--active-bg`                           | 选中承托，另加字重/形状 | #e1e8d9 | #354334 |
| 新 `--focus-ring`                       | 键盘焦点                | #526e40 | #b4cc9a |
| `--danger`、`--tone-rose`               | 失败/危险               | #9f3b32 | #f1a49b |
| `--tone-amber`                          | 需要处理/警告           | #775519 | #e7c28a |
| `--tone-green`                          | 成功                    | #346548 | #abcda9 |
| `--tone-blue`                           | 运行/信息               | #335f8a | #a1bedf |

色值映射到既有 HSL 通道格式，按生成器支持的整数通道量化；这里的 hex 是设计来源，不承诺往返编码逐字节一致。其余身份色调保留既有角色，状态继续使用图形/文字，不只靠颜色。

## 表面与合成

| 旧 token                                               | 新口径与消费约定                                              |
| ------------------------------------------------------ | ------------------------------------------------------------- |
| `--workspace-surface`                                  | 保留工作区表面角色与原生首帧策略                              |
| `--surface-content`                                    | 一般内容；图片主题下消费受约束的内容面                        |
| `--surface-veil-opacity`                               | v6 缺省 90%，有效范围 88–100%；替代旧 40% 缺省                |
| `--surface-veil`                                       | 内容面颜色合成，保持原 token 接线                             |
| 新 `--surface-solid` / `Surface.solidCard`             | 从主题色派生的不透明稳定面；自定义 alpha 内容面不会让浮层变透 |
| `--material-background`、`--material-thick-background` | 映射 `--surface-dialog`                                       |
| `--material-thin-background`                           | 映射 `--surface-menu`                                         |
| 新 `--surface-dialog/menu/code/reader`                 | 分别用于弹窗、菜单、代码和长文，全部稳定实底                  |
| `--composer-background`                                | 稳定输入面，不再沿用旧图片主题 42/70% 例外                    |
| `--bg-mask`                                            | 保留每张旧皮肤的遮罩配置；不再充当背景可见度的唯一参数        |
| 新 `--background-visibility`                           | 背景实际 alpha，亮/暗上限 .14/.16，由合成接口计算             |
| 新 `--background-blur`                                 | 独立模糊，0–20px                                              |

用户字体与主题色的内联覆盖仍优先。旧皮肤内容浓度低于 .88 时按 v6 安全下限呈现，盘上配置不改写。减少透明时 CSS 和应用偏好均强制 100% 内容面与隐藏背景；减少动态由合成输出和媒体 owner 共同落实。

## 字体与几何

- `--font`：Inter + Noto Sans SC，离线注册；用户选择优先，缺省值识别和主题切换清理保持兼容。
- `--font-mono`：保留系统等宽与用户覆盖。品牌 Barlow Condensed 800 注册为独立字体，不把它用于正文。
- `--radius-control`：10→8px；`--radius-input`：18px；card/panel：12px；pill：999px。原有 chip/modal 档位继续可由主题覆盖。
- 常规 ActionButton 36px，图标命中区 32px，触摸继续使用现有 44px 规则。字号仍使用 `--fs-*` 相对档位。

这些角色替代 DESIGN.md 的旧中性灰、旧品牌和低浓度内容裁决；具体能力布局仍由各切片按图稿实现。
