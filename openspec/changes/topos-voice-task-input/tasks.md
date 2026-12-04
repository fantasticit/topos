# 第一阶段语音任务输入任务

- [x] 核查既有插件、录音能力与输入框公开契约。
- [x] 用户已确认第一阶段范围，记录边界。
- [x] 生成并检查实现前初稿图片、规格，独立设计提交 `49345b582`。
- [x] 录音生命周期及核心失败路径的 Red → Green → Refactor → Wire。
- [x] 接通录音界面、审阅回填、发行目录与平台权限。
- [x] 验证真实控制面、草稿与正常任务发送；执行四个变异验证。使用合成音源及本机模型替身，供应商质量不在该结论内。
- [x] 亮暗、窄窗、键盘、原生窗口证据分别留痕；供应商、真实麦克风与 Windows 未实测，明确记录限制。
- [x] Sumi、格式、类型与受影响测试检查，记录未验证项。运行时门禁 `check#r20261203050456775-df2250` 通过。

## 最终原生证据

以下均为 macOS Tauri 原生窗口截图，产品构建提交 `918a198f3`（当前 HEAD），内置资源模式，非浏览器夹具：

- [亮色准备态](assets/native-final-ready-light-918a198f3.png)、[暗色准备态](assets/native-final-ready-dark-918a198f3.png)。
- [录音](assets/native-final-recording-light-918a198f3.png)、[审阅编辑](assets/native-final-review-light-918a198f3.png)、[原发送后任务回复](assets/native-final-task-sent-918a198f3.png)。
- [发送后重开并选择 WAV 转写](assets/native-final-wav-review-918a198f3.png)。
- [620像素原生窄窗准备态](assets/native-final-narrow-ready-918a198f3.png)、[原生窄窗长文本审阅](assets/native-final-narrow-review-918a198f3.png)。键盘路径 Tab → 重新录音 → 填入任务输入框，Escape → 关闭并回焦添加。

旧 `native-*.png` 来自祖先 `d7540aeb5` 的开发服务器模式，仅保留作历史取证；浏览器图不充当真机验收。最终原生测试使用合成音源/音频及本机模型替身，未验证真实麦克风、系统权限、供应商质量或 Windows。完整证据与门禁回执见 [验收记录](verification.md)。

最终局部设计规则见 [最终设计记录](final-design.md)，结构化附件为 `assets/design-system.json`；实现前 `design.md` 保持原设计提交内容。
