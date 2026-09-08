# 技能目录替换与卡片展示

S1 v1，2026-09-07，状态：初稿。根据用户参考图，在界面实现前归档。

![S1 技能目录初稿](assets/draft-light.png)

设计源：[可编辑 HTML](assets/draft.html)；[用户参考图](assets/reference.png)。

## 范围

替换通用预制技能，保留 create-topos-plugin，接入提供的十份技能及其脚本、参考资料、许可证和头像。专家包自带技能按原机制保留，不改动用户工作区的私有文件。

第三方资产放入独立的 @topos/skills 包。@topos/plugin-skill 保留运行时及 create-topos-plugin，领域无关审计边界不变。展示元数据转换为本仓格式，不带个人安装路径和时间。本地头像优先，绝不访问来源清单中的历史本机绝对路径。

工作区、用户级、预制技能的覆盖优先级不变。名称、简介和头像必须来自同一生效版本。

## 交互与状态

入口：插件 → 技能。卡片第一行是头像、名称、加号，第二行是简短说明。宽窗口四列，中等窗口两列，窄窗口一列。卡片打开已有正文详情；加号将技能加入新任务输入框，不自动发送。返回沿用详情关闭路径。可删除来源保留独立删除确认。

头像加载中、缺失、失败均显示同尺寸首字头像。未知元数据回退到技能标识和正文描述。搜索匹配标识、展示名、简介。保留筛选、安装入口、无结果提示，后台错误沿用错误提示。无使用回调时隐藏加号。Tab 聚焦详情与使用按钮，Enter/Space 各触发一次。

## 验收

S1：十一份通用技能可列可读；五份自带头像可取，另五份正常回退，插件开发技能保留。检查亮色、暗色、1440/760/390 像素窗口、长标题、焦点、卡片与加号事件互不重复。

## Direction contract

THESIS：按技能身份与用途快速扫读。

OWN-WORLD：继承象外中性主题、系统字体，采用参考图的横向头部、圆角细边框和独立加号。

STORY：浏览用途、打开内容、选择技能开始任务。

FIRST VIEWPORT：工具带下四列卡片，40px 头像、名称、加号同排，简介两行。

FORM：用户指定的卡片结构，无随机方向选择。

FINISH：unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## 实现后记录

以下为实现后的组件约束与审查记录，不改写上方 S1 初稿的归档时间。暗色事前初稿见 [draft-dark.png](assets/draft-dark.png)。本次沿用 [现有视觉系统](../../../packages/topos-app/DESIGN.md) 与 [产品约束](../../../packages/topos-app/PRODUCT.md)，不建立新的全局视觉世界，不改写全局 DESIGN.md。

### 卡片与响应式

生产组件为 `SkillCards`、`SkillAvatar` 与 `skill-cards.module.css`。沿用系统字体、亮暗主题的卡片面、边框、前景色、语义色和焦点 token；头像是技能身份标识。卡片使用单层细边框，不加装饰阴影。此表面采用 16px 圆角、22px 内边距、168px 最小内容高度与 18px 卡片间距；这些是本次技能目录的局部约束，不提升为全局卡片规范。

头像保持 40 × 40px，原图等比完整显示；回退首字使用同尺寸圆形底与按技能标识稳定分配的主题色。名称可换行，简介限两行；完整内容通过详情阅读。加号为独立的 34 × 34px 按钮，标题区域预留空间，避免长名称与加号重叠。

实际网格按内容容器宽度自动排布：最小列宽为 `min(100%, 280px)`。S1 的“四列／两列／一列”是目标示例，不是按整个桌面窗口宽度硬编码的断点；侧栏和面板可用宽度共同决定列数。减少动态效果偏好会关闭卡片过渡。详情与使用按钮各有独立的可访问名称和可见焦点。

### 技能、头像与来源

十份导入技能为 apple-notes、gmail、humanizer、minimax-docx、minimax-pdf、minimax-xlsx、multi-search-engine、nano-banana-pro、web-access、web-scraper。它们作为第三方资产随 `@topos/skills` 分发，通用预制目录另保留 create-topos-plugin。默认替换范围是通用预制资产：专家包自带技能和用户自行安装的技能保留。这一默认范围已向用户明示，未收到进一步范围变更，不记作用户额外确认。

apple-notes 使用来源自带 PNG；minimax-docx、minimax-pdf、minimax-xlsx、web-access 使用来源自带 SVG。另五份导入技能没有自带头像，采用首字回退；create-topos-plugin 同样使用回退。这里没有生成或重新绘制头像。来源参考图仅用于卡片布局参照，不作为运行时图片资源。

宿主 `skill-display.ts` 从已生效技能来源的目录读取 `skill.json`，并兼容 `_skillhub_meta.json`；显示名称、说明和头像与技能正文使用同一覆盖版本。头像声明存在时只读取该声明，否则发现同目录 `_icon` 图片；只接受技能根内的受支持图片，不使用历史本机绝对路径或远程地址。加载中、缺失和失败回退到首字，覆盖版本不借用被覆盖版本的头像。

### 使用路径

卡片主体进入已有正文详情；加号是与详情按钮并列的独立控件，不把点击冒泡当成操作分流机制。`AppWorkspace` 调用 `composeSkillTask`，等待新会话创建成功，再插入技能并切换至任务起始页；创建失败时不把技能写入旧会话。该路径不自动发送请求。缺少使用回调时不显示加号。可删除来源继续使用独立删除确认，保留搜索、来源筛选和安装入口。

### 图像与验收来源

| 文件                                                                                                           | 来源与用途                                            |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| [reference.png](assets/reference.png)                                                                          | 用户提供的卡片布局参考图                              |
| [draft-light.png](assets/draft-light.png)、[draft-dark.png](assets/draft-dark.png)                             | 界面实现前的方向初稿，设计源为本 change 的 draft.html |
| [implemented-light.png](assets/implemented-light.png)、[implemented-dark.png](assets/implemented-dark.png)     | 实现后的亮暗主题截图                                  |
| [implemented-narrow.png](assets/implemented-narrow.png)、[implemented-small.png](assets/implemented-small.png) | 实现后的窄窗口截图                                    |

实现截图来自连接真实后台的 `skill-catalog-live.fixture.tsx`，渲染生产 `ConnectorsPane`、卡片和头像，包含真实技能列表与头像读取。它是独立验收入口，不包含完整 App 外壳；其中加号回调只记录选中的技能，不能据此声称已在视觉操作中验证新会话及输入框接线。完整 App 接线另由行为测试提供证据。审查结论与边界见 [verification.md](verification.md)。
