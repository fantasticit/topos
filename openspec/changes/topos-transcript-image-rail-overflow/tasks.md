# 任务

- [x] 复现并定位根因（见 design）。
- [x] UX 初稿与 spec 单独提交。
- [x] 轨道占满对话列，单张保持原样。
- [x] 浏览器用例：多张、单张（Chromium、WebKit；去掉宽度时 Chromium 红，独张改满宽时两引擎红）。
- [x] 翻页钮状态：悬停保持底色、描边与投影，键盘焦点描边变色，减少动态效果时一步到位（Chromium、WebKit）。
- [x] 真机证据：macOS 原生窗口，亮、暗、窄窗，构建 `c4880b15f`，隔离目录里的示例会话，不含用户数据。

![亮色，窗口 1280](assets/live-light-image-rail-1280-c4880b15f.png)

![亮色，点翻页钮之后](assets/live-light-image-rail-scrolled-1280-c4880b15f.png)

![亮色，窄窗 820](assets/live-light-image-rail-narrow-820-c4880b15f.png)

![暗色，窗口 1280](assets/live-dark-image-rail-1280-c4880b15f.png)

![暗色，点翻页钮之后](assets/live-dark-image-rail-scrolled-1280-c4880b15f.png)

![暗色，窄窗 820](assets/live-dark-image-rail-narrow-820-c4880b15f.png)

## 已知口子

- 原缺陷只在 Chromium 内核复现，macOS 原生窗口是 WebKit，修复前本来就不溢出。这里的真机截图只证明修复没有带来退化；Windows 上的修复只有 Chromium 浏览器用例，尚未在 Windows 真机上验证。
- 独张图只有浏览器用例，真机示例会话里没有独张货架。
- 翻到头后结束端翻页钮卸载，键盘焦点落回页面，路径未断，留待后续。
- 没有缩略图能力时内嵌文件行不进轨道节奏，多行时每格约 80px，与可溢出的图片格混排时宽度为 0。修复前读数相同，桌面端恒传缩略图能力，不可达。
- Chromium 下鼠标点击翻页钮后按钮保持聚焦，`antd-button.css` 的全局 `:focus` 规则清掉投影，失焦后恢复；底色与描边不变。这是瞬时的视觉差异，未修。
