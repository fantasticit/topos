# R38 设计夹具

v2，2026-12-01，待确认。纯本地设计源；不接产品端口、不读写角色记忆。

从仓库根运行：

```sh
node openspec/changes/topos-desktop-ux-v6/drafts/r38/capture.cjs
```

依赖仓库已安装的 Playwright 1.62.1。脚本直接读取 file URL，无需本地服务器。每方案 9 个状态 × 3 个环境，共计划 54 张；桌面 1100×900，暗色窄窗 390×900，设备比例 1，完整页面截图。运行成功才生成 `capture-results.json`。指挥已在沙箱外生成并抽看 v1 的 54 张 PNG。当前夹具为审阅修订 v2，现存 PNG 和 capture-results.json 仍为 v1；请重跑刷新，不把旧图当 v2 验证。

预览 `index.html` 的参数：`variant=a|b`、`state=list|empty|edit|delete|many|new|save-error|delete-error|motion`、`theme=light|dark`。调整窗口查看窄窗；不在产品正文加入夹具专用切换控件。

列表按钮用于进入样例状态，固定操作第一条样例，不是完整交互原型。保存／删除只提示未连接数据；重新读取仅返回样例列表，不模拟真实草稿恢复。背景框是上下文位置示意。焦点圈定、Esc、焦点恢复、写入忙碌和加载／能力不可用为文档规格，未在夹具实现。不要把夹具行为当作产品能力验收。

源 CSS 直接引用仓库主题 token。上方版本说明、状态名和 motion 页参数属于设计注释，非拟上线文案。完整边界、数据证据与待批清单见 `../../slices/r38-design.md`。
