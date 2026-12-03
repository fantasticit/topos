# 第一阶段语音任务输入验收

验收日期：2026-12-02（America/Los_Angeles）。设计提交 `49345b582` 先于产品实现 `d7540aeb5`。本机界面证据使用该实现的 macOS arm64 Tauri debug.app（独立应用标识），独立数据根 `/tmp/topos-voice-task-home`。拍摄时工作区另有 WAV 类型兼容修复与验收资产，原生插件资源尚未包含 WAV 修复。未修改实际用户配置、未推送或合并。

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
- 实现初版 `d7540aeb5` 的受影响测试 10 个计划通过，回执 tree `037ecaaa89933b6186c348d3a13cfb79ee6b93f8`；后续生产代码更改须刷新回执。
- 生产应用、插件与桌面资源构建通过；debug.app 签名校验通过，主程序和 Node 均为 arm64 Mach-O，内含麦克风用途说明，Node 可执行。
- 3 个原变异分别造成 1 条失败；新增关闭浮层内容缓存的变异造成 3 条失败。全部逐字节恢复，宿主新行为 3 条与原工具条 2 条重跑通过。
- jsdom 中 antd TextArea autosize 发出 height NaN 警告；实际原生/浏览器审阅截图中编辑区尺寸正常，未隐藏该警告。
- 未实测真实麦克风与系统授权、真实供应商识别质量、Windows/WebView2。供应商协议复用既有整段 transcription 线路；本次替身不计作供应商验收。
- 初版原生新会话重挂载路径出现首显超时。最终实现移除本次新增重挂载，切换任务时关闭浮层并用展示通知取消录音；未声称修复通用后台绘制加载超时。更新 bundle 后的原生复验仍待补录。
- 实际浏览器中录音时切换任务，旧音轨 ended；重新同意后再次录音、回填新草稿并发送成功，两个音源音轨最终均 ended，界面 ready=true。
- 620 与 320 像素视口已验证准备及长文本审阅，文档无横向溢出；审阅后 Tab 依次到重新录音与回填，Escape 关闭并回焦“添加”。
