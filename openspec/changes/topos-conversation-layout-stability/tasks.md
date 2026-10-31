# 任务

- [x] 逐帧探针定位根因（见 design）。
- [x] 用户选定方案：窄宽度收成图标。
- [x] UX 初稿与 spec 单独提交。
- [x] 图片悬停改描边。
- [x] 输入框窄宽度收成图标，工具栏不再折行。
- [x] 浏览器用例：UX-01、UX-02、UX-03（Chromium、WebKit）。
- [x] 真机证据：macOS 原生窗口，亮、暗、窄窗（见下，构建 `4baa1cad3`）。
- [x] 按初稿逐项对照：无偏差；思考图标用现有图标库的 `Brain`，初稿里是示意符号。

## 未决问题

- 真机只比对了开合前后的稳定状态，没有逐帧录制；开合过程中是否有多帧抖动，仍只有夹具探针的证据。
- 真机种子数据的模型没有思考配置，思考图标只在浏览器用例里验证过。

## 变异检验

- 恢复 `scale(1.02)`：悬停用例红 2（两个引擎各 1）。
- 恢复工具栏折行：开合用例红 4。
- 标签改 `display: none`：杀不死，是等价变异。`title` 同样提供读屏名称，读屏行为不变。

## 真机验收

macOS 原生窗口，构建 `4baa1cad3`（rebase 到主干之前的提交，rebase 后对应 `8215c3582`，改动内容相同；截图未在 rebase 后重拍），数据为隔离目录里经真实控制面生成的示例会话，不含用户数据。

- `assets/live-dark-sidebar-closed-1000-4baa1cad3.png`、`assets/live-dark-sidebar-open-1000-4baa1cad3.png`：
  窗口 1000px，开合前后输入框顶边与底边都不变（2 倍像素 1270、1558）。
- `assets/live-light-sidebar-closed-1000-4baa1cad3.png`、`assets/live-light-sidebar-open-1000-4baa1cad3.png`：亮色同上。
- `assets/live-dark-narrow-820-4baa1cad3.png`：窄窗 820px，工具栏一行。
- `assets/live-dark-image-hover-4baa1cad3.png`：悬停图片卡片。与悬停前逐像素比对，变化全部落在卡片四边 2～3px 内。

真机发现夹具漏掉的问题：长模型名压到发送按钮，已修并补断言。之后又修了窄窗下模型箭头被压扁，这一处在截图构建之后，未重拍。
