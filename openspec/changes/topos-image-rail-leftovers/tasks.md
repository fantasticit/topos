# 执行记录

- [x] 调查五项现象与既有裁决；确认倒序由文件来源降序列表进入转录回放。
- [x] 保存 UX-D v0.1 局部初稿、交互约定与验收映射。设计材料在实现前写入，但 Git 对 worktree 元数据写入报 `Operation not permitted`，因此未能按规则形成独立设计提交；不得冒充已提交。
- [x] 先写失败用例：`session-files.test.ts` 预期 1→7，实际 7→1，红 1 条。浏览器用例已写，但沙箱中 Chromium 启动被系统拒绝、WebKit 启动中止，未运行到断言。
- [x] 局部修复回放排序、端点焦点、焦点投影和降级行宽度；补正过时注释。
- [x] 依赖构建成功；定向数据与转录用例 14 条通过；`@topos/app typecheck`、改动文件 ESLint、Sumi `run check` 通过。浏览器用例因启动限制未运行，不能声称通过。
- [x] 变异检验：把转录排序临时改回降序，定向用例红 1 条；`finally` 逐字节还原，比较为 `True`。
- [x] 验收退回补正：来源的 `filterEntries` 已在同时间戳时按写入倒序排列；进入转录的 `FileEntry` 只有 `updatedAt`，没有发布序号。旧升序排序保留该倒序；补全同时间戳用例先红 1 条，再在升序排序前反转来源顺序，用例转绿。
- [x] 平局变异检验：临时删去反转，定向用例红 1 条（另 1 条通过）；`finally` 逐字节还原，SHA-256 相同且字节比较为 `True`。
- [ ] 对照 UX-D 进行亮暗、窄窗及桌面原生窗口验收。本沙箱未取得可运行的浏览器或原生窗口，尚无实现截图，不能声称视觉验收通过。

## 尚待完成

- 在允许写入 Git worktree 元数据的环境中，先核查设计材料，再补独立设计提交及实现提交；目前 Git 无法创建 `index.lock`。
- 在可启动浏览器的环境中执行 `conversation-layout-stability.browser.test.ts`，并取亮、暗、窄窗及原生窗口证据。

## 真机验收

macOS 原生窗口，构建 `a6b760575`，隔离目录里的示例会话，不含用户数据。一轮七张图按发布顺序 1→7 显示，点翻页钮后投影保留。

![亮色，窗口 1280](assets/live-light-image-rail-1280-a6b760575.png)

![亮色，点翻页钮之后](assets/live-light-image-rail-scrolled-1280-a6b760575.png)

![亮色，窄窗 820](assets/live-light-image-rail-narrow-820-a6b760575.png)

![暗色，窗口 1280](assets/live-dark-image-rail-1280-a6b760575.png)

![暗色，点翻页钮之后](assets/live-dark-image-rail-scrolled-1280-a6b760575.png)

![暗色，窄窗 820](assets/live-dark-image-rail-narrow-820-a6b760575.png)

翻到头后的焦点转移与无缩略图文件行只有浏览器用例，没有真机验证；Windows 未验证。
