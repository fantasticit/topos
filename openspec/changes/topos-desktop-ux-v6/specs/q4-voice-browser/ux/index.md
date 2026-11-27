# Q4 UX 初稿索引

事前 HTML 共 10 张，只用于审阅。双击文件即可离线打开；每个文件内联 CSS/JS，无 CDN、字体、框架或外部请求。产品实现必须使用 antd，初稿仅表达控件几何与状态，不能直接搬成自绘组件。

## 打开与审阅

- 每页支持 `?scheme=light`、`?scheme=dark`；省略时跟随系统。底部“主题”选择器可原位切换。
- 每页支持 `?state=main|empty|loading|error`；底部“审阅状态”选择器可原位切换。这些是审阅帧，不伪装真实连接。
- 主态就是目前真实未配置/未连接的初次进入状态；没有虚构的成功图、听写记录、设备、伙伴、账号或模型。词典、文本、图片只能由审阅者在本地输入/选择，不落盘、不上传。
- 图像/捕获稿可打开本地文件预览；听写稿可输入文字；词典可添加内存术语；快捷键可录入按键草稿；页签、页面导航、主题和状态切换可操作。语音、权限、原生输入、渠道连接、浏览器执行和图片生成全部不调用服务。
- 先以 1280×800 检查 Cindy 同等尺度，再检查 640/430px。侧栏 260px、行 36px、轨道 920px、外边距 32px、组标题 16px/行名 13px/说明 12px、行内边距 16px。主题语义抄取 `packages/topos-app/theme-palette.json` 的中性 semantic 对，不复用旧图稿森林绿。

## 页面与证据映射

Cindy 实机图根目录：`/private/tmp/claude-501/-Users-custw-Documents-code-topos/f335aa97-6c26-42a0-8d8c-ae94ef48b4e1/scratchpad/device/cindy/`。下列没有专项截图的界面只对照源代码与通用密度，不能声称专项像素验收。

| 初稿                                      | 功能/场景                    | 主态与空态                                              | Cindy 实机参照及源码                                                                                                                       |
| ----------------------------------------- | ---------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [Q4-V1 语音设置](voice-settings.html)     | G41；G35 延期说明；原场景 24 | 未连接服务的设置组 / 尚未配置转写服务                   | 无专项截图；布局参照 settings-general-dark.png；VoiceInputSection.tsx、LiteLlmTranscriptionProvider.ts                                     |
| [Q4-V2 听写与回填](voice-dictation.html)  | G41/G42                      | 目标、录音状态、可编辑审阅区 / 无转写结果               | 无专项截图；VoiceInputSection.tsx、global.ts、ShortcutHoldPhaseController.ts                                                               |
| [Q4-V3 词典与历史](voice-library.html)    | G42                          | 词典/历史互斥页签、本地添加术语 / 无记录                | 无专项截图；VoiceInputDataStore.ts                                                                                                         |
| [Q4-V4 浏览器设置](browser-settings.html) | G54 浏览器子集               | 本机环境与授权设置 / 未连接浏览器                       | 无专项截图；ComputerUseSection.tsx、BrowserBackendSubsection.tsx、BrowserRealProfileSubsection.tsx                                         |
| [Q4-V5 浏览器工作面](browser-task.html)   | G09/G54                      | 地址栏、页面区、就地操作授权 / 无页面                   | 无专项截图；web-browser/BrowserChrome.tsx、BrowserTabBody.tsx                                                                              |
| [Q4-V6 消息渠道](channels.html)           | G43/G44；原场景 141          | 无连接、明确标注的首版候选范围、官方服务未连接 / 无贡献 | settings-im-bot-dark.png；TelegramBotSection.tsx、HookConnectionsSection.tsx；官方/自配分组保留，去掉托管假开关                            |
| [Q4-V7 渠道连接配置](channel-detail.html) | G43/G45                      | 凭据、权限、默认路由、引用、远端未连接 / 无连接         | settings-im-bot-dark.png 为目录参照，无专项详情截图；TelegramBehaviorSettings.tsx、ImDefaultSettingsSection.tsx、TelegramRemoteDevices.tsx |
| [Q4-V8 捕获与交接](capture-handoff.html)  | G51                          | 本地选图审阅；独立人工交接页签 / 未捕获                 | 无专项截图；settings-shortcuts-dark.png 证明截图动作入口；RegionScreenshotOverlay.tsx、input-handoff/types.ts、service.ts                  |
| [Q4-V9 快捷键与设备](input-devices.html)  | G52/G42；原场景 25/96        | 动作行、按键草稿、无真实设备 / 无设备                   | settings-shortcuts-dark.png；input-devices/registry.ts、previewLease.ts、AppShortcutStore.ts                                               |
| [Q4-V10 参考图编辑](image-edit.html)      | G67 仅图片编辑               | 本地参考图、修改要求、未绑定模型、外发确认 / 未选图片   | 无专项截图；mediaCapabilities.ts、providerMediaRuntime.ts、ChatImageView.tsx                                                               |

已用看图能力对照 Cindy 的 `settings-im-bot-dark.png`、`settings-shortcuts-dark.png`，并读取原型场景 24、25、96、141 的亮暗 PNG。旧原型只作为信息结构参考，默认颜色遵守 R0 中性裁决。

## 状态与三帧标注

静止：主态中操作位置固定，未连接原因紧邻控件。过渡：加载帧保留同一个标题、阅读轴和返回/取消位置，禁止重复提交；不使用假百分比或动画进度。详情：通过原位页签或链接进入对应工作面，返回链接可见；审阅结果留在当前工作面，不跳空白页。

实现时动作反馈 160ms，浮层由触发器淡入；初稿不伪造加载时间，不用 setTimeout。减少动态效果关闭全部 transition；减少透明保持实底；高对比增加边框可见度。窄窗侧栏变横向导航、操作换行，长文本自然断行。产品弹窗仍按已有 AppOverlay/OwnedPopconfirm 实现，Esc 取消顶层、返回还焦点。

## 本轮验证记录

- 边界登记：`node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm openspec/changes/topos-desktop-ux-v6/design.md`，返回“已确认”；随后执行 task/context 查询本目录约束。
- 静态核对：Python 标准库逐页检查 10 张 HTML 的中文语言标记、亮暗 token、四态选择、所有本地链接存在、无外链资源；提取内联脚本执行 `node --check`，10/10 有效。没有运行产品用例或构建。
- 设计扫描：`.agents/skills/impeccable/scripts/impeccable detect --json openspec/changes/topos-desktop-ux-v6/specs/q4-voice-browser/ux` 首轮发现 10 个标题跳级，统一修为 h2；收口确认返回 `[]`、退出码 0。
- Sumi：`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 返回 `PASS`、tier=delta，回执 `r20261127032917649-f566d2`。简报含 5 条 protected-paths 信息项；本会话 `git status --short` 只列本目录未跟踪文件，没有修改所列平台路径。
- 浏览器限制：`ego-browser nodejs` 无法在沙箱启动 Ego Lite；CUA 只读环境发现返回 `The browser access host is unavailable`。未请求提权、未重试启动或更换自动化绕行。**没有完成 HTML 渲染截图、实际像素/布局/键盘验证**；指挥需打开文件后检查亮暗与窄窗，不能以静态核对替代视觉验收。
- 未运行麦克风录音、供应商调用或真实渠道收发；这些属于下一阶段功能验收。
