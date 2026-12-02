# v3 验证与修订记录

2026-12-01。只修改此change的设计材料，不改产品代码、测试、配置或依赖，不提交，不写Git或Sumi状态。

## v1 已生成但被退回

用户在沙箱外运行原render，实际已有96张主图及2张文字校样，原captures的issues为0；用户逐张审阅主屏，指出自画近似壳、审批重复、输出另造块、P4混入和待批清单过大。因此v1是**已生成、审阅退回**，不是“0张”也不是通过。

98张旧PNG移至`assets/rejected-v1/`，旧源及回执保留在`drafts/rejected-v1/`。原文件没有被伪造成v2；旧回执的路径按原快照解释，不作为当前运行入口。

## v2 对应审阅的修改

| 退回点             | v2证据                                                                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 近似壳替代现有界面 | `session-engines.fixture.tsx`直接挂AppShell/AppSidebar/ConversationWorkspace/WorkspaceHeader/AppComposer；内部走真实AppTranscript/ComposerModel/审批和ProcessShell |
| 审批结构与文字重写 | 使用真实待批请求、approvalMode和现有formatter，仅一次允许候选+取消；只有请求来源R01新增                                                                            |
| 实时输出另造块     | `fixture-data.ts`更新同一tool/callId的preview；真实ProcessShell显示；无另造标题或跟随按钮                                                                          |
| P4状态矛盾         | 默认不渲染S11/S12；可选只给“后续阶段，暂不审批”标注，不画交接；删除“梅莉”伪模型行                                                                                  |
| 会话头默认替换     | S00—S10保持现有数据；S13-H01独立候选，保留真实identity的联动效果                                                                                                   |
| 169条无法审        | 按屏34条：14项元素/删除表达、20条新增文字；功能已裁决、沿用和样本/P4不计数                                                                                         |

设计新增标记使用虚线与data-draft-change；portal及档名替换只属于夹具，不是未来产品接线。基线S00完全不加载这些装饰。

## 执行证据与边界

- `node .../drafts/catalog-docs.mjs`：输出pending=34、elements=14、newCopy=20；无captures-v2时screenshots=0。
- `node .../drafts/verify-materials.mjs`：检查唯一待批编号、每屏归属、新文字不超过30、P4不混入、活跃文档链接、主目录/邮箱形式、颜色字面量及真实组件挂载；本轮静态材料检查通过，不证明浏览器效果。
- `node node_modules/eslint/bin/eslint.js` 对drafts下活跃mjs/ts/tsx运行：无报错。归档不再作为活跃夹具入口。
- `node .../drafts/render.mjs --build-only`：真实组件完整依赖树Vite编译通过，write=false，输出仅在内存；Vite缓存使用独立临时目录。它不运行模型、命令或产品测试。
- v2 PNG必须重新渲染及逐屏核对。当前会话的本地监听和Chromium Mach注册限制未变化，已知不能运行浏览器；不重复启动失败、不报告v2视觉通过。图稿索引以captures-v2和实际文件为准。
- 未执行Sumi检查（用户禁止写状态）、CLI/SDK协议验证、产品测试、变异、读屏或原生桌面验收。V01—V12仍待核实。

## 重新出图

```sh
node openspec/changes/meyli-session-engines/drafts/render.mjs
```

必须在允许本地监听和Chromium正常启动的环境运行，生成96张v2图与captures-v2回执。脚本操作真实菜单/审批/工具详情，并按显式信号追加模拟输出；不靠固定sleep等截图。首次Vite加载采用有上限的条件等待。

随后按S00与各主屏批量检查亮暗/窄窗/减少动态、虚线新增位置、审批按钮、工具行归属和身份候选。issues=0仍不能替代人工界面审阅。所有图仅是设计夹具，不是产品实现或原生桌面验收。

## v3：对应第二次指挥复核

输入是v2实际96张图、8条issues；8条均为S02/S10的亮暗×标准/减少动态窄窗clipped。已亲自查看以下旧图，确认半透明、权限右侧裁切和菜单说明/框线问题，不只依赖回执：

- S01亮色宽窗standard：模型菜单处于淡入中间帧。
- S02暗色窄窗standard：菜单右侧越界，内外框线互相覆盖。
- S05亮色宽窗standard：详情已挂载但近乎透明，并非根本没有内容。
- S10亮色窄窗reduce：菜单右边界仍越界，说明与选项层级分离。

修订只在设计夹具：有限动画自然结束、可见浮层opacity达到1、连续三个渲染帧几何稳定后截图；四档内侧框与间距统一，自动说明属于同一行，原说明在选项组后；菜单按真实锚点避让视口。S05新增独立收起状态，展开态必须检查百分比和Progress实际可见。

运行时门禁保留clipped并新增透明度、内容横向裁切、权限行重叠/错位、额度内容缺失检查；失败仍计issues或中止，不放宽或跳过。默认13屏共104张v3图，v2文件保留，回执分开。审批仍34项、20条文字。

本轮新鲜证据：活跃脚本ESLint无报错、静态材料检查通过，真实组件依赖Vite编译通过（write=false）。再次运行实际render仍在页面加载前失败：`listen EPERM: operation not permitted 127.0.0.1`。因此**v3实际0张，未取得issues回执，未完成新图人工核对，不能报告issues=0或交付通过**。旧8条不能被静态编译覆盖。
