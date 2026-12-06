# 任务记录

- [x] 从截图、网页标题栏布局与 Tao 原生坐标换算定位10pt偏差。
- [x] 记录范围、事前 UX 图与规格，初稿需独立提交。
- [x] `65c26b7b6` 同时修正默认与 macOS 覆盖配置，均由 y16 改为26。
- [x] 原生亮暗、1000×760、展开收起、键盘及系统填充/全屏退出路径核对；控件对齐的证据边界见下文。
- [x] 11 条现有桌面端回归、原生编译与 delta 检查已通过。最终受影响验证和独立评审结果以 Sumi 回执为准。

## 实现验收与证据范围

- 基线：`a6d39bda250790e0dfebbd9ab39508eadc8dd3cc`，事前设计提交 `fd6a8ca56`，实现 `65c26b7b6`。仅两项原生窗口 y 参数改变，网页48px轨道和居中布局没有改变。
- [用户原始截图](assets/user-reported-titlebar.png)显示系统红绿灯高于网页工具。对照 [基线原生窗口](assets/live-baseline-fd6a8ca56.jpg)与新构建，自动捕获期间 macOS 用紫色 Window sharing 指示器遮住三颗灯；**这些自动截图不能直接证明三颗红绿灯的可见像素已共线**。不将共享指示器当成红绿灯。
- 为验证目标几何，使用[离屏 AppKit 探针](assets/titlebar-geometry-probe.swift)，执行 `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk xcrun swift openspec/changes/topos-macos-titlebar-alignment/assets/titlebar-geometry-probe.swift`。它不显示窗口或发送输入，沿当前 Tao 0.35.3 `inset_traffic_lights` 的同一父容器换算测量系统按钮，三颗灯在旧值16下均为14pt、新值26下均为24pt。完整[输出](assets/titlebar-geometry-output.txt)。它验证当前系统的原生按钮几何与库算法，不冒充对运行中 Tauri 窗口的直接坐标探针。
- 新构建采用本 worktree Rust 源码，`cargo build --offline`，本机 SDK 临时指定26.5，复用编译缓存；TAURI_CONFIG 覆盖只用于验收应用标识、5178开发地址、1000×760初始窗口及空资源清单，trafficLightPosition 从当前生产配置读取为26。Vite 通过现有源码别名加载本 worktree，宿主已构建，使用独立临时用户目录。没有替换用户安装版或修改真实用户配置。
- S1/S3：[暗色展开](assets/live-dark-expanded-65c26b7b6.jpg)、[亮色展开](assets/live-light-expanded-65c26b7b6.jpg)，均为原生1000×760窗口（2000×1520图）。未新增颜色、文字和动画。
- S2：[暗色收起](assets/live-dark-collapsed-65c26b7b6.jpg)，鼠标收起、⌘B恢复成功，图标命中区和导航状态保持。
- S3：[系统填充](assets/live-light-filled-65c26b7b6.jpg)、[全屏退出后](assets/live-light-restored-65c26b7b6.jpg)，1512×860窗口（3024×1720图）。系统 Window sharing 菜单 Full Screen → Entire Screen 进入，View → Toggle Full Screen 退出；退出后界面和原生窗控菜单恢复。因共享指示器遮挡，不能宣称直接目视验证全屏退出后的三颗灯像素位置。
- 现有 `shell.test.ts` 6条与 `cargo-test-wiring.test.ts` 5条通过；原生前后构建均成功（3条既有 dead_code 警告）；Impeccable detector 输出空数组，delta PASS `r20261206071717584-e17faf`。不新增只断言配置数值的测试，不把这些回归当作对齐证据。
- 本次未逐个点击关闭和最小化；关闭以⌘Q结束验收，系统填充和全屏菜单实际可用。未测其他 macOS 版本。屏幕共享遮挡下的直接视觉核对为剩余验收限制。
