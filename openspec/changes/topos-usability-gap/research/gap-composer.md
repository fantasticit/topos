# 输入框（composer）差距调研：Topos vs Cindy

路径缩写：

- T-app = /Users/custw/Documents/code/topos/packages/topos-app/src
- T-ui = /Users/custw/Documents/code/topos/packages/topos-ui/src
- T-host = /Users/custw/Documents/code/topos/packages/topos-host/src
- C = /private/tmp/claude-501/s/904744444592/scratchpad/ref/cindy/apps/desktop/src/renderer

方法说明：只读源码，没有跑应用。标注"推断"的条目是读代码推出来的，没有真机复现；标注"未确认"的条目缺少关键证据。

---

## 按影响排序的差距（13 条）

### 1. @ 引用只能找到 `uploads/` 里的文件，项目里的文件引用不了｜判定：Topos 明显差（接近缺失）

- **用户体感后果**：用户用"打开本地文件夹"把一个代码仓库建成工作区，输入 `@` 想引用 `src/xxx.ts`，列表里只有自己上传过的文件和本会话产物，项目文件一个都搜不到。这是 agent 产品里最高频的动作之一，用户的感受是"@ 没用"。另外匹配只认子串、不排序，文件一多很难找。
- **Cindy 做法+证据**：`@` 会扫描整个工作目录（文件、目录、agent、会话、浏览器标签等），把查询词传给扫描端，用模糊匹配加打分排序（名字命中 +100，路径命中 +50）。证据：`C/lib/atResourceService.ts:10-17`（职责说明）、`:357`（`scanAtResources(agentKind, { workingDir, cap, query })`）、`:509-540`（模糊打分）；面板 `C/components/new-chat/AtMentionPanel.tsx:13-31`。
- **Topos 现状+证据**：宿主只列 `<工作区根>/uploads/`（`T-host/workspace-files.ts:2-15`、`:103`），最多 500 行，按修改时间截断；界面分两组，"工作区文件"（实际只有 uploads）和"本会话产物"（`T-app/features/workspaces/ui/FilePicker.tsx:44-47`，截断提示 `:59-61` 还让用户"把 uploads 里不需要的文件移走"）。过滤是 `includes` 子串匹配，不排序（`T-app/shared/lib/file-picker.ts:44-61`）。工作区确实可以是本地文件夹（`T-app/features/conversation/ui/composer/ComposerWorkspace.tsx:24,26-31`）。插件侧的 `mentionSources` 契约里也没有插件提供项目文件（`T-app/features/mention-sources/model/mention-sources.ts:1-9`）。
- **改进方向**：宿主增加"按查询词在工作区根下检索文件和目录"的能力（遵守 gitignore、有上限、可取消），界面改成模糊匹配加打分排序，uploads 只作为其中一组。

### 2. 草稿只存在内存里，重启、刷新或崩溃后全部丢失｜判定：Topos 明显差

- **用户体感后果**：写了一大段任务描述，应用更新重启、WebView 重载或崩溃后，输入框是空的。切会话不会丢（同一窗口内有效），但"跨重启保留"是用户默认会有的预期。侧边栏也看不出哪个会话有没发出去的草稿（侧边栏行组件里没有草稿相关逻辑，`T-app/features/conversation/ui/SidebarSessionRow.tsx` grep 不到 draft，**未确认**是否有别的地方显示）。
- **Cindy 做法+证据**：内存存储是唯一事实源，同时把正文镜像到 localStorage（按账号分开存，400ms 防抖，30 天 / 200 条 / 512KB 上限，发送或清空时删除），并跨窗口同步。证据：`C/lib/composerDraftPersistence.ts:1-17,23-27`、`C/lib/composerDraftStore.ts:14,428`（`flushComposerDraftPersistence`）；草稿存在标记 `C/hooks/useComposerDraftPresence.ts`。
- **Topos 现状+证据**：`const drafts = new Map<string, string>()`，注释写明"只在当前窗口内按工作区与会话保留"（`T-app/features/conversation/ui/composer/use-composer-draft.ts:8-9`）。`useWindowDraft` 只负责关窗时的未保存提示（`T-app/shared/ui/use-window-draft.ts:4-40`），不落盘。
- **改进方向**：把正文（附件引用可以先不存）防抖镜像到本地持久存储，按工作区加会话为键，设置有效期和条数上限，发送或清空时删除。

### 3. 任务运行中只能"排队"或"中止后插队"，不能插话引导当前这一轮｜判定：Topos 缺失

- **用户体感后果**：agent 跑长任务时发现方向偏了，用户想补一句"别改那个文件"。Topos 只有两个选择：等这一轮跑完，或者中止当前运行（已经做了一半的工作被打断）。用户只能二选一，体验上很别扭。
- **Cindy 做法+证据**：运行中发送有"排队 / 插话（steer）"两种投递方式。插话会把消息并入正在运行的这一轮、不打断，用户可以在设置或发送键悬停提示里切换默认方式。证据：`C/hooks/useComposerFollowUpPreference.ts:1-21`；`C/components/new-chat/ChatInput.tsx:766-788`（steer 相关 props）、`:1397`；`C/components/new-chat/SendDeliveryTip.tsx`。
- **Topos 现状+证据**：有草稿时发送就是入队，空着时圆钮是停止（`T-app/features/conversation/ui/composer/AppComposer.tsx:165-167,833-842`）。队列项的"立即执行"语义是"中止当前运行，优先处理这一项"（`T-app/features/conversation/model/queue/composer-queue.ts:6-7`）。core 和界面里没有找到运行中注入用户消息的通道（`topos-core/src/loop/turn.ts` 只在终止拦截点有一次"插话"）。
- **改进方向**：core 在轮次之间的工具调用间隙接受注入的用户消息，界面在运行中发送时提供"插话 / 排队"两种投递方式，并保留一个默认值。

### 4. 中文输入法组字时按 Esc 取消候选，会顺带把正在跑的任务停掉｜判定：Topos 缺陷（推断，未真机复现）

- **用户体感后果**：任务运行中，用户在输入框里用拼音打字，按 Esc 想取消候选词，结果正在运行的任务被中止。不可恢复，而且用户很难联想到原因。
- **Cindy 做法+证据**：输入框里所有 Esc 和快捷键分支都先排除 `event.isComposing`。证据：`C/components/new-chat/ChatInput.tsx:3915`（`event.key === 'Escape' && !event.repeat && !event.isComposing`）、`:3998`。
- **Topos 现状+证据**：
  - 默认停止快捷键是 `Escape`（`T-app/features/preferences/model/app-shortcuts.ts:42`）。
  - 表单级 `onKeyDown` 调用 `stopOnShortcut`，判断条件只有 `defaultPrevented`、`busy` 和快捷键匹配，没有 `isComposing` 或 `keyCode 229`（`T-app/features/conversation/ui/composer/AppComposer.tsx:182-211,819-826`）。
  - 组字期间 ProseMirror 的 keydown 不会 `preventDefault`（编辑器自己的 `handleKeyDown` 在 `isComposing` 时直接返回 false，`T-ui/shared/ui/ComposerEditor.tsx:158-160`），事件冒泡到 form 后命中停止逻辑。
  - 全局快捷键那一层是排除了 `isComposing` 的（`T-app/app/routing/use-app-shortcuts.ts:136`），说明这里是漏防。
- **改进方向**：`stopOnShortcut` 先排除 `nativeEvent.isComposing` 和 `keyCode === 229`，再补一条输入法组字时按 Esc 的行为用例。

### 5. 上传途中切换会话，那份附件会静默消失｜判定：Topos 缺陷（推断，未真机复现）

- **用户体感后果**：拖进一个大文件，上传过程中切到另一个会话看了一眼再切回来，附件区是空的，没有任何报错。文件其实已经落进 `uploads/`，用户会以为没传上去，于是再传一次，产生重名文件。
- **Cindy 做法+证据**：文件按真实路径引用，不需要渲染层上传内容（`C/components/new-chat/ChatInput.tsx:2706-2750`，用 `getFilePath` 取路径）。草稿存储按 sessionId 寻址，异步迁移有专门的恢复检查点（`C/lib/composerDraftStore.ts:841-921`）。
- **Topos 现状+证据**：
  - `AppComposer` 在切会话时不重新挂载，只换 `draftKey`（`T-app/features/conversation/ui/composer/ComposerDock.tsx:310-319`）。
  - 上传完成回调里的 `addAttachment` 闭包持有的是旧 key 的 `setAttachments`（`AppComposer.tsx:445-449,629-646`）。
  - `update` 发现 `latest.current.key !== key` 就直接 return（`use-composer-draft.ts:24-28`），所以结果既不写进旧会话，也不写进新会话。
  - 上传状态行按 scope 过滤后看不到了（`use-attachment-uploads.ts:65`）。
- **改进方向**：上传结果按发起时的会话键写入草稿存储，不依赖当前挂载的那份状态；切回原会话时附件应该在。

### 6. 拖拽只在文字编辑区本身生效，没有落点高亮｜判定：Topos 明显差

- **用户体感后果**：用户把文件拖到输入框卡片的边距、工具条，或者拖到对话区，都没有反应（或者行为不确定）。拖动过程中也没有"可以松手"的视觉反馈，用户不知道能不能拖。
- **Cindy 做法+证据**：整张输入卡片接管 dragenter/over/leave/drop，用计数器避免闪烁，显示虚线落点遮罩。对话区还可以把拖拽转发给输入框（`externalDragOver`）。文件夹会变成目录引用。证据：`C/components/new-chat/ChatInput.tsx:1849,10013-10050,10116-10128,876`；`C/lib/composerDrop.ts`。
- **Topos 现状+证据**：只有 ProseMirror 的 `handleDrop`（`T-ui/shared/ui/ComposerEditor.tsx:208-211`）。全仓 `onDrop` 只出现在队列排序和设置页（grep 结果）。Tauri 配置里 `dragDropEnabled: false`（`packages/topos-desktop/src-tauri/tauri.conf.json:22`），文件拖放走 HTML5 事件。目录会被 `size>0` 过滤静默丢掉（`T-ui/shared/lib/paste-files.ts:74-76`）。**未确认**：拖到非编辑区松手时 WebView 会不会导航去打开文件。
- **改进方向**：把整张输入卡片（以及对话区）设成落点，加上悬停遮罩；拖入目录时给出明确提示，不要静默丢弃。

### 7. 粘贴"文本优先"：从访达复制文件再粘贴，可能粘进来的是文件名｜判定：Topos 差（未真机确认）

- **用户体感后果**：在访达里 ⌘C 一个文件，到输入框 ⌘V，出来的是一行文件名，不是附件。部分浏览器"复制图片"时剪贴板也同时带文本，结果也一样。
- **Cindy 做法+证据**：粘贴时先遍历 `clipboardData.items`。只要有 file 项就按附件处理：有真实路径的按文件、目录按目录引用、没有路径的位图按剪贴板图片，然后才走文本管线。证据：`C/components/new-chat/ChatInput.tsx:2697-2758`（注释 2704-2710 列了三种来源）。
- **Topos 现状+证据**：`filesFromClipboard` 的第一条规则就是"剪贴板里有 `text/plain` 就当文本粘贴"（`T-ui/shared/lib/paste-files.ts:6-10,48-52`）。这条规则是为了防 Word / 网页富文本附带的快照图被误当附件，但它也会把"文件 + 文件名文本"的组合当成文本。**未确认**：WKWebView 下访达复制的文件是否同时带 `text/plain`，需要真机验证。
- **改进方向**：按剪贴板来源细分：有 `text/html` 富文本时才走文本优先；带文件 URL 或纯文件项时走附件。

### 8. 长文本粘贴不折叠，而且每敲一个键整个输入框组件都重渲染｜判定：Topos 差（性能未实测）

- **用户体感后果**：粘一段几千行的日志，输入框被撑满、滚动很长，正文很难编辑。之后每敲一个字都要全量序列化文档，再重渲染 1300 多行的 `AppComposer`，大草稿下打字会卡。
- **Cindy 做法+证据**：
  - 超过 24 行或 4000 字符的粘贴会折叠成一枚"粘贴文本"芯片，点开可以查看和编辑，发送时内联原文（`C/components/new-chat/longPasteText.ts:8-21`、`ChatInput.tsx:2771-2779`、`PastedTextChipNode.tsx`）。
  - 普通键入不触发 React 渲染，只有触发符、空和非空、单行和多行这几种状态切换时才渲染（`C/components/new-chat/composerRenderGate.ts:1-25`、`ChatInput.tsx:3233,3316`），并且用 rAF 合并（`composerFrameScheduler.ts`）。
- **Topos 现状+证据**：
  - 每行粘贴都拆成一个段落节点，没有任何折叠（`T-ui/shared/ui/plain-text-clipboard.ts`，`plainTextClipboardParser`）。
  - `onUpdate` 每次都执行 `getText()` 全文和 `textBetween(0, from)`，再调用 `props.onChange` 触发 `setDraft`（`T-ui/shared/ui/ComposerEditor.tsx:226-237`）。
  - `setDraft` 会重渲染整个 `AppComposer`，包括 `matchingFiles`、`slashPicks` 等计算（`AppComposer.tsx:435-436,717-760`）。
  - 输入框最大高度是 200px（`T-ui/shared/ui/composer-editor.module.css:7-8`）。
- **改进方向**：超过阈值的粘贴折叠成可预览、可编辑的文本块；把每次按键的状态更新收窄到触发符和空态切换，正文按需读取。

### 9. `/` 不列出本机编程引擎自带的命令和技能｜判定：Topos 缺失（引擎侧是否上报，未确认）

- **用户体感后果**：用户在走本机 Codex / Claude 的会话里敲 `/`，看不到引擎原生的命令和用户、项目目录下的技能，只能凭记忆手打。打错了也没有补全。
- **Cindy 做法+证据**：`/` 汇总三个来源：桌面命令、agent 内置命令白名单、agent 用户和项目目录下扫描到的技能，统一渲染并按来源分流执行（`C/lib/slashCommands.ts:1-14`；面板 `C/components/new-chat/SlashCommandPalette.tsx`）。
- **Topos 现状+证据**：`/` 的来源是插件命令、召唤专家和专家团、专家配置卡、插件贡献的分区（`T-app/features/launchpad/model/slash-picker.ts:182-246`）。在 host、core、app 和各插件里 grep `.claude/skills`、`.codex/prompts`、`slash_commands`，只命中技能安装插件（`topos-plugin-skill/src/install.ts`），没有命中任何"列出引擎命令"的逻辑。未注册的斜杠输入会原样发给模型（`AppComposer.tsx:850-866`）。
- **改进方向**：由引擎适配层上报它支持的命令和技能清单，作为一个通用的 `/` 来源接进来（平台不认识具体是哪个引擎）。

### 10. 模型选择器没有"最近使用"和"收藏"｜判定：Topos 差

- **用户体感后果**：在多个服务商、几十个模型之间来回切，每次都要打开菜单再搜索或滚动。常用的两三个模型没有快捷入口。
- **Cindy 做法+证据**：有"最近使用"分区（`C/components/new-chat/UnifiedModelPanel.tsx:77,158,347-353`），有模型和模型组收藏（`C/components/new-chat/modelPickerPreferences.ts:2-6,15-21`），还按模型记住思考档位和快速模式（`modelPickerPreferences.ts:35-37`）。
- **Topos 现状+证据**：有搜索、模型组、按渠道分组（`T-ui/features/models/ui/ComposerModel.tsx:107-134,207,248-277`），但 grep `recent`、`最近`、`favorite` 都是零命中。
- **改进方向**：在选择器顶部加一个"最近使用"分区（3 到 5 个，按会话或全局记录），收藏可以放到后续再做。

### 11. 思考档位藏在模型菜单里，交给本机引擎处理时不显示｜判定：Topos 差（引擎那一半未确认）

- **用户体感后果**：调一次推理强度要先打开模型菜单，再在里面找"思考档位"，工具条上也看不出当前是哪一档。消息交给本机引擎（Codex 等）处理时，这个控件直接消失。
- **Cindy 做法+证据**：工具条上有独立的强度入口和快捷菜单（`C/components/new-chat/ComposerEffortTrigger.tsx`、`EffortQuickMenu.tsx`、`EffortSlider.tsx`），而且按模型记住档位（`modelPickerPreferences.ts:35-36`）。
- **Topos 现状+证据**：`ComposerThinking` 作为 `configuration` 塞进 `ComposerModel` 的菜单内部（`T-app/features/conversation/ui/composer/AppComposer.tsx:1087-1091`）。只有在 `mainModelChosen` 为真时才渲染（`ComposerDock.tsx:405-414`），选中引擎时为 null。
- **改进方向**：把当前档位作为模型按钮旁的一个独立小控件常驻显示；引擎如果支持推理强度，走同一个通用控件。

### 12. 没有语音输入｜判定：Topos 缺失（影响中低，macOS 系统听写可以兜底）

- **用户体感后果**：不能按住说话录一长段需求。只能依赖系统听写，而系统听写和输入框的发送、排队不联动。
- **Cindy 做法+证据**：完整的语音输入实现，包括长按手势（`VOICE_INPUT_LONG_PRESS_MS = 450`）、录音波形、权限引导、失败音频重放、草稿内的识别中文本装饰。证据：`C/voice-input/VoiceInputButton.tsx:20`、`C/voice-input/useVoiceInput.ts`、`failedAudioReplay.ts`、`C/components/new-chat/VoiceInputDraftDecoration.ts`。
- **Topos 现状+证据**：在 `topos-app`、`topos-ui` 和 `topos-desktop/src` 里 grep `speech`、`dictation`、`getUserMedia`、`microphone`，只命中朗读相关的转录代码（`transcript-speech.ts`）和图标，没有输入侧实现。
- **改进方向**：先做一个"按住录音、松开转写成草稿文本"的最小闭环，并说明失败时音频保留、可以重试。

### 13. 上传期间不能发送；附件失败只有一句警告，没有重试｜判定：Topos 略差

- **用户体感后果**：大文件上传期间发送按钮被禁用，用户要干等。上传失败后只出现一条警告，需要重新拖一次。
- **Cindy 做法+证据**：文件按路径引用，基本不需要等待（`ChatInput.tsx:2735-2747`）。附件条有缩略图、悬停预览和预览大图（`C/components/new-chat/ComposerAttachments.tsx:98-136,186-252`）。
- **Topos 现状+证据**：`sendDisabled(..., uploading)`（`AppComposer.tsx:269-276,1111-1116`）。失败处理由 `settleAttach` 写进 `attachRefusal` 一条警告（`AppComposer.tsx:499,629-646`、`application/composer/attachment-upload.ts:61-68`），没有重试入口。进度、剩余时间和取消是有的（`AttachmentUploadStatus.tsx:27-61`），这一点不差。粘贴和拖放即使能拿到本机路径也一律上传内容，只有回形针按钮走路径（`AppComposer.tsx:629-646` 对比 `ComposerAttach` 的 `uploadPath`）。
- **改进方向**：允许"发送后等附件就绪再投递"，或者至少让失败的那一行留在附件区，并提供"重试"。

---

## 持平或 Topos 不差的项（没有列入差距）

- **输入法回车误发送**：`handleKeyDown` 先排除 `isComposing` 和 `keyCode 229`（`T-ui/shared/ui/ComposerEditor.tsx:158-160`），持平。
- **发送键与换行**：Enter 和 ⌘/Ctrl+Enter 可以二选一，Shift+Enter 换行（`ComposerEditor.tsx:174-191`、`ComposerShortcutPicker.tsx`），持平。
- **上下键翻历史**：只在首行和末行接管，有选区时不接管，翻历史时保存当前草稿（`T-ui/shared/ui/composer-history.ts`），持平。
- **排队管理**：队列支持立即执行、删除、撤回编辑、拖拽排序（`composer-queue.ts:3-14`、`ui/queue/ComposerQueue.tsx`），基本持平（差在没有插话，见第 3 条）。
- **上传进度**：有百分比、剩余秒数和取消（`AttachmentUploadStatus.tsx`），持平。
- **`/` 和 `@` 在正文中间触发**、**弹层按上方剩余空间限制高度**（`slash-picker.ts:153-155`、`SlashPicker.tsx:83-86`），持平。
- **输入框高度**：Topos 最大 200px，Cindy 最大 186px，持平。

---

## 最该先修的 3 条

1. **第 4 条：Esc 在输入法组字时误停任务。** 改一处判断就能消除一个不可恢复的误操作，成本最低、收益最确定。修完要补一条输入法组字时按 Esc 的用例。
2. **第 1 条：@ 只能引用 uploads。** 在本地项目工作区里，这是 agent 输入框最核心的能力，现在实际上不可用，对"好不好用"的体感影响最大。
3. **第 2 条和第 5 条：草稿与附件丢失。** 草稿跨重启不保留，切会话时正在上传的附件静默丢失。两条都属于"丢用户的东西"，而且第 5 条连提示都没有。修法是同一个方向：让草稿存储按会话键寻址，并且持久化。
