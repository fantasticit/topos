# 任务

- [x] 定位根因（见 design）。
- [x] UX 初稿与 spec 单独提交。
- [x] 去掉上限、纵向局部滚动与导轨贴底。
- [x] 用例：真实浏览器里长内容不产生卡内纵向滚动；加回导轨限高时两档窗口都变红。
- [x] 真机证据：macOS 原生窗口，亮、暗、窄窗，构建 `c8ac4c721`。隔离目录里经真实团队流程产生的示例会话，两位成员各写回 60 段结论，不含用户数据。

![暗色，窗口 1280](assets/live-dark-member-card-flat-1280-c8ac4c721.png)

![暗色，窄窗 820](assets/live-dark-member-card-narrow-820-c8ac4c721.png)

![亮色，窗口 1280](assets/live-light-member-card-flat-1280-c8ac4c721.png)

![亮色，窄窗 820](assets/live-light-member-card-narrow-820-c8ac4c721.png)

滚轮停在卡片上时对话区一路滚到顶，没有被卡内滚动截住。

## 已知口子

- Windows 真机未验证。
- 真机示例会话是收场后的卡片，运行中逐步变长的卡片只有浏览器用例。
- 真机未覆盖失败卡片的收场原因与展开的指令原文，这两处只有样式表用例。
- 窄窗下输入框工具栏带团队标记时较挤，与本次改动无关。
