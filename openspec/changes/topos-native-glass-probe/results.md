# 原生 Liquid Glass 可行性验证结果

> **已撤销（2026-09-16）。** 这份 change 描述的东西**已经不在代码里了**——用户明确
> 要求去掉界面里的液态玻璃与受触发光，随后连系统那一层（`NSVisualEffectView` +
> 透明窗口）一并撤掉。撤销的经过、逐条删了什么、以及为什么，记在
> `openspec/changes/topos-hig-global-ux/design.md` 的「液态玻璃整套撤销」一节。
>
> **正文以下一个字没改**：它是当时真做过、真量过的记录，留着是为了让下一个人在重新
> 考虑这条路之前先读它，而不是从零再试一遍。

2026-09-16 · 范围：独立原型，未接入生产 Tauri 窗口或 React Composer。

## 结论

当前机器（macOS 26.6.2，arm64）上，**底层 WKWebView → NSGlassEffectView → contentView 内的
透明 WKWebView** 的合成路径可行。原生 regular 能采样 WebKit 内容；原生 clear 的边缘能观察
到字符的压缩/弯折。背景 A/B 切换后采样颜色变化，不依赖截图贴图或手画 CSS 高光。

这证明的是 AppKit/WebKit 层级组合，不等于已经证明 Tauri 生产主窗口的完整接入。

A/B 切换证明背景变化后重新采样，不是连续动画帧率或延迟测试。截图来自迭代中的不同构建，
不能视为同一构建的完整受控矩阵。独立审查结论：可交付可行性原型，不能宣称生产接入完成。

## 证据

![regular 开启，背景 A](assets/native-glass-on-a.png)

![同背景，玻璃关闭](assets/native-glass-off-a.png)

![clear 边缘校准，背景 A](assets/native-glass-clear.jpg)

![clear 背景 B 实时采样](assets/native-glass-clear-b.jpg)

![暗色 regular](assets/native-glass-dark.png)

![760px clear 校准](assets/native-glass-narrow.jpg)

![真实 App 预览正文 + 原生 regular 输入区](assets/native-glass-app-preview.jpg)

图片来源：本机原型窗口的 CUA/ScreenCaptureKit 合成截图。色块和字符为合成光学校准内容，
不是产品主题、真实会话或生产设计。真实正文图只加载 `app.html?conversation=1` 的假数据 App。
顶部实验控件覆盖在正文上，属于诊断窗口，不是生产布局。

## 验证记录

- 原型编译成功；运行日志类名 `NSGlassEffectView`，两个 WebView 导航到 `READY`。
- 同背景玻璃开/关、A/B 采样、clear/regular、浅/暗、760px 窄窗已观察。
- 程序化输入→WebKit script message→原生回调：`SELF_TEST=PASS`。
- CUA 可访问输入值；聚焦后粘贴中文成功，真实 `a` 按键进入输入框。
- 用户也在测试窗口中输入了中文和多行文本；原生本地消息回调显示收到字数。
- 自动化注入中文 `typeText` 曾遇到 IMK/ScreenCaptureKit 错误，不据此声称中文输入法专项通过。
- 不读取真实会话，不调用宿主，不发送任务；本地回调只保留在内存并输出字数。

## 不能冒充已解决的部分

1. 原型输入区是简单 HTML textarea，不是真实 React Composer。生产的 model/workspace/permission、
   mention、附件、提交、取消、IME、焦点返回、快捷键和弹出选择器都还需状态桥接与回归。
2. 原型的背景是独立 WKWebView，尚未在 Tauri 所有权下插入真实 glass view。需要先确认视图生命周期、
   resize/DPI、z-order 与 window chrome，不应把整个 Tauri WebView 随意重挂到 contentView。
3. 透明 WKWebView 使用 `drawsBackground` KVC，生产前需要平台接缝/API 审计。
4. SDK 头文件标注 `effectIsInteractive` 为 macOS 27，本机 macOS 26 未调用；原生按压能量响应未验证。
5. 未测试 Windows、旧 macOS、减少透明度/提高对比度开关、性能/耗电和中文输入法专项。
6. 在纯白内容底上，原生 regular 也很克制；不要为“显眼”重新添加固定斜向渐变。

## 复现

需要 macOS 26+ 和含 NSGlassEffectView 的 Swift/AppKit SDK。

```sh
bash packages/topos-desktop/scripts/run-native-glass-probe.sh
```

如需真实 App 假数据正文，先运行 topos-app 的 Vite，再使用：

```sh
bash packages/topos-desktop/scripts/run-native-glass-probe.sh --app-url 'http://127.0.0.1:5173/app.html?conversation=1'
```

点击“真实正文”切换；真实正文保持 regular。“折射校准”只在合成背景切换 clear。
关闭窗口即退出。构建目录位于单次 `mktemp` 目录，不修改项目或系统配置。
