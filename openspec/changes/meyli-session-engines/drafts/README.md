# v3 真实组件设计夹具

2026-12-01。v1的近似壳已被指挥审阅退回；原图及旧源只作历史材料，保存在`assets/rejected-v1/`与`drafts/rejected-v1/`，不作为v3通过或审批证据。旧源相对路径未重接，不作为可运行入口。

本轮只改此change内的设计材料。产品代码、测试、配置、依赖、Git与Sumi状态不改，不提交。

## 渲染命令

从仓库根目录，在允许本地监听和Chromium启动的环境运行：

```sh
node openspec/changes/meyli-session-engines/drafts/render.mjs
```

默认生成v3的104张图：S00真实基线、S01—S10主屏、额外S05收起摘要、S13会话头独立候选，各亮暗×宽窄×标准/减少动态。宽1280×900，窄430×932。文件名`{screen}-v3-{light|dark}-{wide|narrow}-{standard|reduce}.png`；回执为`captures-v3.json`，不会覆盖或复用v1回执。

仅编译真实组件依赖树、不启动监听和浏览器：

```sh
node openspec/changes/meyli-session-engines/drafts/render.mjs --build-only
```

仅重建逐屏审批与图稿索引、校对登记：

```sh
node openspec/changes/meyli-session-engines/drafts/catalog-docs.mjs
node openspec/changes/meyli-session-engines/drafts/verify-materials.mjs
```

可选`--include-p4`会多截S11/S12两组**真实基线加延后标注**。它们明确写“P4后续阶段，暂不审批”，不画交接/附件新功能，不计本轮待批；默认不生成。

## 源码对应

| 文件                          | 作用                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| `index.html`                  | Vite的React入口，不再包含手写壳                                                                           |
| `session-engines.fixture.tsx` | 真实AppShell/AppSidebar/ConversationWorkspace/WorkspaceHeader/AppTranscript/AppComposer；不替换它们的HTML |
| `fixture-data.ts`             | 脱敏模型、会话、工具行和真实宿主请求形状；模拟输出通过显式信号追加                                        |
| `draft-extensions.tsx`        | 只为不存在的新元素挂portal；权限档名只改夹具中实际文本，虚线标出差异                                      |
| `style.css`                   | 只给设计标注和新增元素设样式，原组件直接使用产品CSS/token                                                 |
| `catalog.mjs`                 | 14项元素/删除表达、20条新增文字；沿用、样本、P4和未要求建议分开登记                                       |
| `catalog-docs.mjs`            | 按屏生成34条待批与索引，不重复统计跨屏文字                                                                |
| `render.mjs`                  | 使用R36同源Vite别名、指定Playwright模块和临时缓存，真实点击控件出图                                       |
| `verify-materials.mjs`        | 材料静态核对，不是产品测试或真机验收                                                                      |

S03直接由真实宿主审批卡渲染，只有允许一次候选和现有取消动作，approvalMode沿用；R01来源标记才是新增。S04直接由真实AppTranscript→ProcessCard→ProcessShell渲染，在同一工具详情追加模拟输出，不再出现另造输出块或跟随按钮。

S00—S10保持原会话头和梅莉的转录头像身份。只有S13提供真实identity候选，并保留它会让composer隐藏模型/权限上下文的真实联动，供单独审阅；不伪造尚不存在的组合能力。

## 已有能力与新增设计的分界

模型/权限菜单通过真实控件打开；处理记录和工具详情沿用真实折叠；审批通过真实请求上下文与现有formatter展示。portal装饰只是设计补绘，不是未来产品接线实现。新增处标`data-draft-change`，图上虚线是设计标注，不是产品样式。

Vite编译通过只证明真实组件依赖能编译。PNG需重新运行并审阅；v2的8条裁切问题是修订输入，不是v3通过证据。即使v3生成，也只属于设计夹具，不证明CLI、权限协议、读屏、完整键盘路径或原生桌面通过。

## v3终态与排版检查

`capture-stability.mjs`等有限动画结束、浮层合成opacity达到1且连续三个渲染帧布局不变，再测量和截图；标准与减少动态都走同一检查，不禁用动画、不用固定sleep。无限运行指示动画不作为浮层入场等待条件。

S02/S10保留真实权限菜单，四个选项统一内描边标注和行距；自动说明放入其按钮的同一内容列。只读文字沿用，比较框表示四档整体排版。已有安全/危险说明移到选项组后，危险确认继续沿用；菜单按真实锚点向视口内避让。

S05详情打开后必须有可见的来源百分比与Progress；另有S05收起摘要屏。脚本检查opacity、浮层与内容裁切、四行重叠/对齐、额度内容及底部剩余；任何不满足都会记录issues，不能把编译成功或等待函数返回当成0 issues。
