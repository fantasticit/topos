# 将本地八个专家包适配为 Topos 随仓资产

## 来源与范围

来源为用户提供的 `/Users/zhaoxu/Documents/experts`。此轮新增八个包，保留头像、专业分析方法、参考文档和实际用到的脚本：

| 包                          | 定义数（含主理人） | 技能数 |
| --------------------------- | -----------------: | -----: |
| ai-content-creator-team     |                  7 |      1 |
| engineering-assurance-team  |                  6 |      1 |
| engineering-workflow-skills |                  1 |      1 |
| job-hunt                    |                  1 |      4 |
| marketing-campaign-team     |                  5 |      1 |
| mermaid-diagram-expert      |                  1 |      1 |
| opc-team                    |                  9 |      9 |
| stock-partner-team          |                  7 |      3 |

合计 37 份定义、21 份技能，其中 5 位团队主理人不进入子代理目录。全库变为 31 个包、10 个团队、84 个可独立指派的专家。

工程流程技能保留 Addy Osmani 的 MIT 许可证与原作者；上游清单记载其由 CodeBuddy Marketplace 移植。OPC 来源声明为 WorkBuddy，方法论来自 Easy 的 opc-methodology，原清单 CC-BY-NC-SA-4.0 声明保持。其余作者及许可证按源清单保留；没有提供的许可证不臆造。对模型的宿主指令与清单展示不沿用原平台品牌，本节保存出处。

## 适配决策

- 转换 `.codebuddy-plugin/plugin.json` 为唯一的 `expert.json`，不携带原平台配置目录、下载标记和打包脚本。移除不生效的 plugin、dependencies、_note_profession；把实际技能全部声明到清单。
- 专家 frontmatter 保留 name、description 与实际工具依赖。嵌套展示字段由清单承担，skills 改为正文中的带包名 Skill 调用。预算由宿主控制，不在资产里承诺 maxTurns。
- 分类编号映射到现有中文分类：工程、内容与创意、产品与设计、运营与人力、行业咨询、金融与投资，避免源编号变成新页签。
- 营销内容成员改名为 marketing-content-creator，避免覆盖既有 content-creator；名单、文件名与正文引用同步。
- 团队通过 work_create 指派，完整报告通过产物工具交付，工作项终态通知后从黑板读取引用。成员默认只读，工程修改与生图交给有写权限的主理人；不通过资产扩大沙箱权限。
- Skill 返回 SKILL_ROOT，命令显式赋值并使用绝对资源路径。资源目录只读。中间数据在 drafts，最终成果通过 artifact_publish 的 name 契约发布；不得沿用源平台文件数组或绝对路径参数。
- OPC 工作状态在 drafts/opc，正式成果另行发布；统一 MVP 阶段目录名称，消除上游两种写法。
- 股票数据接入用户配置的 westock-mcp 服务器，只声明 data_* 与 tool_*；不授予组合修改或交易入口。参考中的裸名称是远端名，实际调用使用 mcp__westock-mcp__ 前缀。
- 网页查询是可选 search MCP，媒体服务是可选 media MCP；服务器 ID 明确写入各包 README。工具是否安装、参数与能力仍以本轮真实工具表为准。
- 图像生成使用 image_generate 的 prompt/path/size；视频生成、图片编辑、配音和视频理解不伪装成 Topos 内置能力。保留创作方法，重写专有服务参数与模型路由；本地剪辑使用已安装的 FFmpeg。
- Mermaid 使用固定版本 beautiful-mermaid 1.1.3，按其 import 导出使用 ESM。安装脚本复制可执行资源到指定工作区目录，依赖不写回安装包。
- 求职搜索保留查询映射、合并去重和链接验证。可选兼容后端以 TOPOS_JOB_SEARCH_URL 显式指定，不扫描端口或读取其他宿主凭据。无后端时使用已配置搜索 MCP 或用户提供的 JD。
- 移除股票 bin/init_task 的原平台统计上报，以及 render.py 和提示词中的隐式调用；HTML 渲染和头像内嵌保留。

## 验证边界

覆盖清单、名册、头像、资源路径、技能声明、宿主召唤作用域、工具白名单和脚本离线行为。真实外部金融、搜索与媒体服务需要用户配置；没有实际服务和凭据时不声称验证过实时数据或视频生成。Python 脚本的 requests、beautifulsoup4、Pillow 与本地 FFmpeg 不作为 Topos 运行时依赖隐式安装，使用说明列明前提。

## 本轮验证记录

- 专家包全量 23 条用例通过，包含 31 包加载、名册、头像、引用路径、金融工具可选白名单、参考文档链接与显式搜索服务配置。
- 桌面宿主按召唤读取八包的全部 21 个技能；同时回归预制人格、团队展示、技能目录与专家接线。
- 真实脚本冒烟：中文 Mermaid → SVG / ASCII；职位列表合并去重；缺少搜索服务时返回不可用；股票报告 HTML 合成并内嵌头像。
- 手工变异：将 signal-chief 的金融数据 MCP 前缀改错，金融工具用例失败 1 条；用备份逐字节还原并核对 SHA-256。
- 独立 review 完成，修正搜索异常文案的旧工具名与 HTML 技能的 Glob 资源定位残留。

- 补充审查修正股票 HTML 技能的默认交付规则及命令赋值、工程参考脚本的真实路径与只读资源边界，并修复两条缺失的参考文档链接；链接审计先红后绿。
