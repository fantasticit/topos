# 第一阶段语音任务输入验收

验收日期：2026-12-02（America/Los_Angeles）。设计提交 `49345b582` 先于产品实现 `d7540aeb5`。现有原生界面证据使用该实现的 macOS arm64 Tauri debug.app（开发服务器模式、独立应用标识），独立数据根 `/tmp/topos-voice-task-home`。这些原生截图早于生命周期与 WAV 修正，不代表最终内置资源版本已验收。未修改实际用户配置、未推送或合并。

## 已验证的链路

1. 在实际任务输入框“添加 → 语音输入”打开插件，勾选本次音频发送同意。
2. 浏览器和原生 WebView 各使用显式合成的 Web Audio 音源替代 getUserMedia；其余录音适配器、MediaRecorder 编码、停止、Blob/base64、控制面和模型请求均为产品实现。
3. 本机 OpenAI compatible 替身接收 `/v1/audio/transcriptions` 并返回固定文字。原生请求上传约 404 KiB，浏览器约 244 KiB；这些数只证明音频确实穿过请求，不证明识别质量。
4. 审阅编辑文字后回填原始草稿凭证；此时未调用聊天服务。点击原有发送按钮后，任务记录显示编辑后的文字，`/v1/chat/completions` 收到请求并在任务中显示替身回复。
5. 浏览器停止后检查所有音轨均为 ended；单元用例覆盖取消、空音频、上限、编码失败和迟到授权回收。

浏览器转写文案改为“请整理当前项目的启动流程，并按优先级列出三项改进建议。”；原生文案改为“请核查原生语音任务输入链路，并给出验收结论。”，截图可逐项对照。

## 证据索引

| 文件                                                                                                                         | 证据范围                                                      |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `assets/design-light.png`、`assets/design-dark-narrow.png`                                                                   | 实现前初稿，不是真机截图                                      |
| `assets/browser-ready.png`、`assets/browser-recording.png`、`assets/browser-review-dark.png`、`assets/browser-task-sent.png` | 实际网页应用暗色流程，1272×818                                |
| `assets/native-ready-light.png`、`assets/native-ready-dark.png`                                                              | 实际 macOS 原生窗口明暗准备态，1280×800 @2x                   |
| `assets/native-recording-light.png`、`assets/native-review-light.png`、`assets/native-task-sent.png`                         | 原生合成音源录音、审阅编辑及任务回复                          |
| `assets/native-mime-diagnostic.png`                                                                                          | WebView 实际将 WAV 文件标识为 `audio/x-wav` 的诊断现场        |
| `assets/browser-narrow-ready.png`、`assets/browser-narrow-review.png`                                                        | 修正后的实际浏览器 620×800 准备态与长文本审阅态               |
| `assets/browser-320-ready.png`、`assets/browser-320-review.png`                                                              | 实际浏览器 320×800 的插件浮层，全部操作可见；不覆盖完整桌面壳 |
| `assets/mutation-results.json`                                                                                               | 四个故意破坏实现的变异被用例杀死，并逐字节还原                |

## 验证与限制

- 语音插件 10 文件、27 条用例通过；包含 WAV 别名复现先红再绿，以及隐藏后迟到授权释放、再次录音只回填新草稿。类型检查、lint 通过。
- 宿主工具条驻留、草稿凭证、草稿修改、模型缺失、插件续约与展示通知回归通过。
- 最终实现 `918a198f3` 的受影响测试 10 个计划通过，回执 tree `9431a3f6825036da7092cc2bc8fdcbf2232ef94f`，包括 WAV 类型及宿主生命周期回归。
- 生产应用、插件与桌面资源构建通过；debug.app 签名校验通过，主程序和 Node 均为 arm64 Mach-O，内含麦克风用途说明，Node 可执行。
- 3 个原变异分别造成 1 条失败；新增关闭浮层内容缓存的变异造成 3 条失败。全部逐字节恢复，宿主新行为 3 条与原工具条 2 条重跑通过。
- jsdom 中 antd TextArea autosize 发出 height NaN 警告；实际原生/浏览器审阅截图中编辑区尺寸正常，未隐藏该警告。
- 未实测真实麦克风与系统授权、真实供应商识别质量、Windows/WebView2。供应商协议复用既有整段 transcription 线路；本次替身不计作供应商验收。
- 初版原生新会话重挂载路径出现首显超时。最终实现移除本次新增重挂载，切换任务时关闭浮层并用展示通知取消录音；未声称修复通用后台绘制加载超时。最终内置资源版本复验见下节。
- 实际浏览器中录音时切换任务，旧音轨 ended；重新同意后再次录音、回填新草稿并发送成功，两个音源音轨最终均 ended，界面 ready=true。
- 620 与 320 像素视口已验证准备及长文本审阅，文档无横向溢出；审阅后 Tab 依次到重新录音与回填，Escape 关闭并回焦“添加”。

## 最终桌面构建与原生复验

- 最终产品实现提交：`918a198f3f9297ceab5a34c6d86f315649f4cb15`。以下 `native-final-*-918a198f3.png` 全部拍摄自该提交，无像素编辑。
- `tauri build --debug --bundles app` 生成内置静态资源应用；宽窗 1280×800，窄窗初始 620×800，均为独立标识。两者签名完整性、封装资源及原生二进制门禁通过；主程序、宿主、Node 为 arm64，Node 实际 v24.21.0。
- 原生检查器确认 `location.protocol=tauri:`、`isSecureContext=true`、`getUserMedia` 和 `MediaRecorder` 均为 function。没有为绕过缺失 API 创建 mediaDevices。
- 本次最终录音使用显式 Web Audio 合成音源替代 getUserMedia；MediaRecorder、编码、上传、转写、编辑、草稿回填和发送保持真实产品路径。ASR 替身收到 146252 字节请求，原发送收到聊天请求，任务展示编辑后的内容与替身回复。
- 录音停止后进入审阅，编辑为“请验证最终内置资源版本的语音任务链路，并给出验收结论。”；回填只更新原草稿，随后点击原有发送按钮才创建任务。发送后重开语音界面显示准备态，重新同意后选择真实系统文件面板中的合成 WAV，转写再次成功；WAV 请求 32313 字节。
- 原生窄窗用同一 WAV 转写后编辑成长文本，两个操作均完整可见；Tab 依次进入“重新录音”“填入任务输入框”，Escape 关闭并回焦“添加”。
- 首次自动化启动时 Mac 锁屏，解锁后发现验收窗口仍在后台。诊断为 document.visibilityState=hidden 且绘制帧未执行；从原生 Window 菜单前置窗口后 visible 且绘制帧恢复，重启并前置应用后插件正常加载。该证据说明本次后台验收环境问题；未修改通用绘制等待策略，也不宣称修复所有后台加载超时。

| 最终原生图片                                                                                                                                         | 范围                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `assets/native-final-ready-light-918a198f3.png`、`assets/native-final-ready-dark-918a198f3.png`                                                      | 最终构建亮暗准备态                                  |
| `assets/native-final-recording-light-918a198f3.png`、`assets/native-final-review-light-918a198f3.png`、`assets/native-final-task-sent-918a198f3.png` | 录音、编辑和原有发送后结果                          |
| `assets/native-final-wav-review-918a198f3.png`                                                                                                       | 发送后重开并通过系统面板选择 WAV 转写               |
| `assets/native-final-narrow-ready-918a198f3.png`、`assets/native-final-narrow-review-918a198f3.png`                                                  | 620×800 原生窄窗准备及长文本审阅，截图1240×1600 @2x |

此前独立评审 12 项：9 项通过、2 项后续、A1 因缺原生窄窗及 tasks 引用阻断；运行时 `check#r20261203043556924-254ab9` 退出码1。该阻断对应的新证据现已补齐，最终复核与新回执另行记录，旧失败不改写为通过。真实麦克风/系统授权、真实供应商识别质量及 Windows 仍未实测。

## 最终门禁回执

- 新一轮独立复评的 9 项全部通过，两份 submit 均退出码 0，Sumi 已接受。
- 在上述代码、资产与设计记录冻结后重跑：`PASS check#r20261203050456775-df2250 tier=runtime`，退出码 0。此前 A1 原生窄窗阻断已由最终原生证据解除。
- 运行时仍记录一项非阻断维护后续：既有四子条件表达式规范问题；本次没有扩大范围重构。
- 随后的变更仅补录本回执和任务勾选，不改变产品行为或验收图片。未推送、未合并。
