# 任务

- [x] 用户确认范围，定位根因。
- [x] 实现前归档 S01 初稿及规格。
- [x] 调整输入栏 CSS：仅增加 width: auto 和 padding-inline: 8px。
- [x] Prettier、ESLint、Impeccable 检测及 Sumi delta 通过；浏览器布局及菜单验证见下文。
- [ ] 当前构建亮、暗、窄窗原生证据；安装版不代表本次修改。

## 实现验收（浏览器夹具，非原生）

- 1280px / full：短名称 110×32px（改前 210px 宽），左右内边距 8px，相邻发送按钮间距 8px。
- 920px、760px / icons 与 600px / tight：90×32px，沿用紧凑间距 2px。
- 400px / wrapped：模型按钮仍可见且高度不变。
- 长模型名称：上限 210px，省略生效；菜单打开、Escape 关闭回焦通过。
- 亮色与暗色夹具截图：[亮色](assets/browser-light.png)、[暗色窄窗](assets/browser-narrow-dark.png)。
- Sumi delta：r20261205072944452-781a2d 通过。runtime 检查要求 affected 回执，未通过；本次没有执行全量构建或行为回归。
- 原生验收未完成：当前安装版为旧构建，不能作为本次改动证据；独立工作区开发服的后台构建缺少工作区依赖产物，夹具可以运行，但不据此声称原生验收通过。
