# 外部 Agent 验收记录

日期：2026-09-07。环境：Windows、Node 22.17.0、pnpm 10.0.0。实现起点为中心仓 `b837153f`；最终同步与复验另见下文。未配置 Topos 主模型的路径使用真实 CLI/host 组合根验证。

## 功能证据

| 范围     | 实际验证                                                                                                                                             |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 协议     | 假 App Server 和假 CLI 覆盖创建/恢复、UTF-8 分片、partial/full 去重、未知事件、错误/退出、重复终态及取消竞态                                         |
| 持久性   | 先记录交付文本，大事件入 BlobStore；索引写入失败后从事件快照恢复；重启不重放旧队列                                                                   |
| 作用域   | 同名会话跨用户、工作区隔离；工作项、日志、绑定与收件箱均校验归属；新建会话不复用旧任务                                                               |
| 生命周期 | 两宿主真实执行器接线；主轮次结束后委派继续，结果进入持久收件箱；追加顺序、停止清队列、停止后立即继续、宿主退出清理                                   |
| 授权     | 拒绝零启动、取消后答复失效、授权参数冻结、重启重新授权；输出日志没有 Topos 凭证注入                                                                  |
| 进程     | Windows 真实 Job Object：父进程先退出仍回收后代、保留真实退出码；常见 cmd 入口通信和取消；危险批处理参数在创建监督进程前拒绝                         |
| Git      | 临时仓库验证脏源不复制、HEAD 基线、工作树隔离、过期指纹、脏目标、二进制/新增/提交差异、正常 hooks、hook 失败和冲突保留；detached HEAD 选择目标后合入 |
| 界面     | 配置、创建、队列、停止、详情、日志、差异及确认合入组件；真实应用组合根的外部引擎创建/首条消息接线；亮暗主题与窄窗口检查                              |

## 本次按影响面运行

- `pnpm --filter @topos/plugin-external-agent test`：18 个文件、34 条通过，含领域无关检查。
- `pnpm --filter @topos/plugin-external-agent --filter @topos/cli --filter @topos/host --filter @topos/app run lint`：退出码 0。
- 三个运行时包 `build`：退出码 0；App 生产构建：退出码 0。
- App、CLI、core、doctor、host、新插件、tools、desktop 八包 `typecheck`：退出码 0。
- Windows 原生门禁映射：App 19 文件/174 条，CLI 9 文件/30 条，host 7 文件/30 条，插件 18 文件/34 条，doctor 1 文件/2 条，tools 1 文件/111 条，desktop 3 文件/50 条，均通过。
- core 的 Windows 进程入口清单首次检出本次新增监督器；补充明确 `windowsHide` 清单后，`command-tool-vocabulary`、`windows-hide`、`model-visible` 三文件共 16 条通过。
- desktop 的上述验证包含暂存后真实加载插件及 Node 监督器启动，覆盖 koffi 和 cross-spawn 随 sidecar 的依赖接线。

完整包测试曾运行：App、CLI、host 的全量并非全绿。对旧基线 `b837153f` 单独安装同一锁文件依赖并重跑相同失败文件，确认 Windows 路径/符号链接/权限、POSIX shell 假设等既有失败。App 的 type-scale 与 summon-catalog 两项同样在原 main 复现。本次新增的 capability 数量、依赖白名单、工具清单和界面映射失败已修复并定向复验。记录这些事实不等于豁免推送钩子，推送仍按仓库原生 Windows 计划执行。

## 真实 Codex

使用正式 CLI 的 `runCommand`、外部会话通道和管理命令，在新建临时 Git 仓库执行，无 Topos 主模型或主模型连接。

1. Codex `0.139.0`，指定 `gpt-5.4-mini`，创建 `proof.txt` 为 `alpha`。
2. 恢复同一平台/Provider 会话，修改为 `beta`；源仓库仍干净。
3. 收到真实 `turn/started` 后发送停止，通道返回 `interrupted`。
4. 同一会话继续，将文件改为 `gamma`，通道返回 `ok`。
5. 读取差异，人工核对仅新增 `proof.txt`、内容 `gamma`、目标 main 干净。
6. 用该次指纹调用显式合入命令；结果 `conflict: false`，源仓库文件为 `gamma`，状态干净。

状态检查实测 Codex 为 `ready`，Claude 为 `not-installed`。Codex 本机默认配置曾因旧 CLI 与模型不兼容而失败，不能从 ready 推断任意模型可用；适配器指定模型时使用 `model/list` 的默认推理强度，避免继承不兼容的本机强度。没有读取或发布 CLI 登录凭证。临时会话 ID、机器绝对路径和完整 Provider 日志保存在系统临时目录，不随源码提交。

重跑脚本：先构建插件与 CLI，运行 `assets/live-codex.mjs <Codex绝对路径> <仓库外状态文件绝对路径>`，再运行 `assets/live-codex-followup.mjs <状态文件>`。第二阶段只产生差异，审阅后单独调用管理命令合入。

## 关键路径变异

运行 `node openspec/changes/topos-external-agent/assets/mutations.mjs`，分别移除授权取消守卫、替换恢复线程标识、保留取消队列、在投影中注入未记录文本、把中断恢复改为完成。五项均返回测试失败，每项检出 1 条失败；每次恢复后核对 SHA-256 与原字节一致。摘要见 [mutation-results.json](assets/mutation-results.json)，详细临时报告不随源码提交。

## UX 实现检查

`assets/verify-ui.mjs` 使用正式组件的离线预览入口生成实现截图。亮暗配置、引擎、授权、详情及 600 像素窄窗口共九张，页面异常为 0，窄窗口无横向溢出。已查看授权窄窗口和合入详情图片。图中示例内容是视觉夹具，不作为真实 Provider 执行证据。

![授权：窄窗口暗色实现](assets/implemented-authorization-narrow.png)
![差异与合入：亮色实现](assets/implemented-details-light.png)

事前设计见 [design](design.md)，实现截图与事前草图区分保存。行为测试验证真实请求参数、队列状态和确认指纹，不通过颜色或静态文案断言证明功能。

## 未验证边界

Claude Code 未安装登录，真实兼容性验收未完成；Unix 进程组尚未在 Unix 实机验证；本次不声称已制作桌面安装包。独立 review 的原四项发现及增量界面问题均已修复并复查关闭，详见 [review.md](review.md)。

## 最终中心仓同步与增量复验

已 rebase 到中心仓 main `a8727acb`，自动合并未产生文本冲突。对新事件流实现另跑并发/恢复及模型可见性四个文件，26 条通过、1 条平台条件跳过；CLI、host、App 及全部运行时依赖重新构建通过。真实 Codex 完整流程在同步后的新临时仓库再次完成，最终手动合入返回无冲突、文件内容为 `gamma`、源仓库干净。

增量审查补齐两处边界：CLI 直接会话也遵守 work 与外部能力开关；前端外部任务查询按会话和工作区端口隔离，跨作用域查询失败不复用旧绑定。CLI 零启动回归先失败 1 条，修正后创建/恢复及开关两文件 15 条通过。前端换会话、换端口、停用三条先失败；输入区改变原生提交权限的断言也先失败，随后移除硬编码。外部 CLI 的完全访问权限仍只由宿主的任务授权控制。

并行任务派发证据来自工作项/状态机契约用例；真实 Git 临时仓库和真实 Codex 验收均按顺序运行，未声称已做真实 Git 并行压力测试。推送前仍由仓库钩子执行本次完整影响面计划，结果记录在 PR。

最终前端定向复验三文件 6 条通过，App/CLI/host/插件类型检查通过。新引擎选择仍走真实应用组合入口；外部会话输入保留原生提交的 sandboxMode，后端按冻结的任务授权执行。

## 推送钩子中的 Git 夹具隔离

首次真实 pre-push 在插件 Git 用例处失败。根因是测试中的直接 Git 调用继承了钩子的 GIT_DIR/GIT_COMMON_DIR 等，cwd 指向临时目录仍不能改变 Git 的目标仓库。这次调用误写了本任务 Git 分支/索引与共享配置；随后依据推送前已记录的 HEAD 和配置有效值恢复，核对功能工作树干净、原 main 的 HEAD 与文件无变化。没有推送测试提交，也未使用硬重置删除工作文件。

首先修正测试夹具和验收脚本：每一次直接 Git 调用使用清理后的独立环境，不改 Git hooks 策略。新回归显式注入另一个临时仓库的 Git 环境，先复现失败，再验证夹具在自己的仓库提交、诱饵配置逐字节不变。Topos 自身的 GitCommands 原本已经清理 GIT_/TOPOS_，没有继承这份仓库绑定。推送门禁保留并重新执行。

沿同一污染源复查还发现 Provider 启动环境保留 GIT_*：Topos 自己的 GitCommands 清理不能保护外部 CLI 后续启动的 Git。现已在 Provider 环境边界一并移除这些变量；两个 Provider 恢复契约直接核对 supervisor 的实际启动环境，先失败 2 条，修正后 3 文件 11 条通过，插件构建通过。夹具隔离三个 Git 文件 5 条通过，另补诱饵索引不存在的前后断言并单独复验通过。
