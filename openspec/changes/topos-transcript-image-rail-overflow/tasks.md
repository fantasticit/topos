# 任务

- [x] 复现并定位根因（见 design）。
- [x] UX 初稿与 spec 单独提交。
- [x] 轨道占满对话列，单张保持原样。
- [x] 浏览器用例：多张、单张（Chromium、WebKit；去掉宽度时 Chromium 红，独张改满宽时两引擎红）。
- [x] 真机证据：macOS 原生窗口，亮、暗、窄窗，构建 `6944308f5`，隔离目录里的示例会话，不含用户数据。

![亮色，窗口 1280](assets/live-light-image-rail-1280-6944308f5.png)

![亮色，点翻页钮之后](assets/live-light-image-rail-scrolled-1280-6944308f5.png)

![亮色，窄窗 820](assets/live-light-image-rail-narrow-820-6944308f5.png)

![暗色，窗口 1280](assets/live-dark-image-rail-1280-6944308f5.png)

![暗色，窄窗 820](assets/live-dark-image-rail-narrow-820-6944308f5.png)

## 已知口子

- 原缺陷只在 Chromium 内核复现，macOS 原生窗口是 WebKit，修复前本来就不溢出。这里的真机截图只证明修复没有带来退化；Windows 上的修复只有 Chromium 浏览器用例，尚未在 Windows 真机上验证。
- 独张图只有浏览器用例，真机示例会话里没有独张货架。
