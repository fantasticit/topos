# @topos/cli

Topos 的命令行宿主，也是两个组合根之一。它负责配置、终端 IO、协议传输、运行作用域与通用插件安装，不拥有插件的业务算法。

CLI 只通过 [builtin catalog](../topos-builtin-plugins/README.md) 接入官方插件，不在生产源码中逐个 import 官方插件包。核心运行时见 [@topos/core](../topos-core/README.md)，架构裁决见 [插件纵向切片设计](../../openspec/changes/topos-plugin-vertical-slice/design.md)。

## 快速开始

需要 Node >= 22。在仓库中先安装依赖并构建 CLI 的依赖闭包：

```sh
pnpm --filter @topos/cli... build
pnpm --filter @topos/cli exec topos init
pnpm --filter @topos/cli exec topos
```

`topos init` 是交互配置向导。模型配置保存到数据根下的 `cli/config.json`，引导文件 `~/.topos/home.json` 记录数据根等引导信息；具体合并规则见 [settings.ts](./src/commands/settings.ts)。

## 核心命令

```text
topos                          进入持续会话，需要输入通道
topos run [任务]               有任务时运行一次；无任务时进入持续会话
  -p <文件>                    从文件读取任务
  --json                       输出 JSON-lines 协议帧，使用非交互模式
  --interactive / --no-interactive
  --max-turns <N>              模型请求步数预算
  --session <id>               续用会话
  --transport inproc|stdio     选择同进程或 stdio 传输
topos replay <sessionId>       从日志重放会话
topos report <runId>           导出脱敏的运行现场
  --out <文件>                 指定输出文件
  --include-files              额外包含工作区文件正文，缺省不含
topos init                     运行配置向导
topos doctor                   检查端点、沙箱与插件诊断
topos ws list|use <id>|new <id>
topos daemon start             启动后台服务，驻留前台
topos daemon status|stop|uninstall
topos --version / --help
```

`--max-turns` 沿用已有参数名，预算实际按模型请求的步数计数，不是整场 REPL 的输入次数。`daemon stop` 只停止当前服务，`uninstall` 还撤销开机自启注册；后台执行使用宿主程序，不把常驻业务循环放进 CLI 命令实现。

当前参数以 `topos --help` 与 [args.ts](./src/commands/args.ts) 为准。

## 插件命令与运行贡献

官方插件通过 `PluginCliCommand` 提供命令名、帮助与执行函数，子参数解析、格式化和业务错误处理都在插件内。例如：

| 命令                                  | 实现归属                                   |
| ------------------------------------- | ------------------------------------------ |
| `topos automation …`                  | [定时任务插件](../topos-plugin-automation) |
| `topos artifact …`、`topos library …` | [产物插件](../topos-plugin-artifact)       |
| `topos skill …`                       | [技能插件](../topos-plugin-skill)          |
| `topos mcp …`                         | [MCP 插件](../topos-plugin-mcp)            |

CLI 的 [plugin-cli.ts](./src/commands/plugin-cli.ts) 只负责通用消费：保留核心命令名、收集贡献、查找命令、传入 IO 和宿主服务。核心命令不可覆盖，插件间重名也在注册时拒绝。帮助由实际命令贡献与 capability 环境元数据生成；命令被禁用后不再参与解析。

**外部动态插件目前不参与顶层 argv。** 不能把 `addCliCommand` 理解为“安装任意用户插件后就多了一个顶层命令”。顶层解析早于动态插件授信加载；动态插件仍可在获准加载后贡献工具、运行上下文与斜杠命令。

运行装配同样通用：

- [runtime-plugins.ts](./src/commands/runtime-plugins.ts) 激活官方目录、发现动态插件、执行授信与 owner 冲突处理。
- 已静态加载的 owner 传给动态加载器，不会因同名发行包再次激活而撤销原插件。
- capability 依赖按通用顺序解析，未知依赖或循环不能被当作启用。
- 同 owner 的能力必须全部有效，才安装其直接工具、专家来源、提示词、命令和运行贡献；没有声明 capability 的旧插件保持兼容。
- 管理控制、历史投影与资源基础设施不等同于模型能力开关。安装失败或撤销时，注册贡献和已创建的作用域资源都必须清理。
- REPL 跨轮复用会话作用域；一轮结束释放 run，不取消仍属于会话的后台任务。关闭会话和进程时等待对应资源释放。

插件只消费通用 services，例如打开进程/工作区、读取配置与模型档案、获取时钟和后台健康、注册作用域清理。它们不导入 CLI 内部设置或 dispatch。

### 显式工作区初始化

插件可通过只读 `workspace-scaffold` catalog 返回相对路径与模板内容。CLI 的 [scaffold.ts](./src/commands/scaffold.ts) 统一校验路径、父目录与模板冲突，并用独占创建方式写入，不覆盖已有文件。

模板归插件所有；查询 catalog 不写盘，普通打开工作区也不重复创建样例。初始化行为不能藏进 workspace lifecycle。

## 配置与环境变量

环境变量用于本次显式覆盖，优先于持久设置，再落到默认值；模型设置逐字段合并，不因只覆盖模型名而丢掉凭证。

| 变量                                                         | 作用                                                           |
| ------------------------------------------------------------ | -------------------------------------------------------------- |
| `TOPOS_HOME`                                                 | 数据根；未显式设置时使用引导配置或默认 `~/.topos`              |
| `TOPOS_USER`                                                 | 用户标识                                                       |
| `TOPOS_WORKSPACE`                                            | 本次工作区，优先于 `ws use`                                    |
| `TOPOS_MODEL_BASE_URL`、`TOPOS_MODEL_API_KEY`、`TOPOS_MODEL` | 模型端点、凭证与模型名                                         |
| `TOPOS_MODEL_FILL_USAGE`                                     | 预先声明端点缺失的用量字段，逗号分隔，`cache` 表示缓存读写两项 |
| `TOPOS_MODEL_USAGE_SCOPE`                                    | 输入量口径：`cache-included` 或 `cache-excluded`               |
| `TOPOS_SANDBOX_MODE`                                         | 缺省 `workspace-write`                                         |
| `TOPOS_SANDBOX_ENFORCEMENT`                                  | 要求的完整性，缺省 `partial`                                   |
| `TOPOS_SHELL`                                                | 命令解释器的绝对路径                                           |
| `TOPOS_HOST_ENTRY`                                           | 自定义安装位置的后台宿主程序路径                               |
| `TOPOS_ASCII=1`                                              | 终端符号降级为 ASCII                                           |

端点遗漏用量字段时，core 会补零并记录缺项；`TOPOS_MODEL_FILL_USAGE` 是声明已知缺项、抑制对应提醒，不是允许补零的开关。统计与显示必须区分“端点报告零”和“端点没有提供”。

插件开关及领域配置由插件的 `envKey` / `environment` 声明，完整列表见 `topos --help`。例如上下文窗口 `TOPOS_MODEL_CONTEXT_WINDOW` 的运行策略归上下文插件；CLI 只消费显示所需的配置事实。

**CLI 的能力开关使用环境配置；桌面宿主的持久化能力偏好不会自动跨宿主生效。** 共享数据根与贡献协议不意味着两端读取彼此私有的开关文档。

Unix 默认使用 bash；Windows 按部署适配规则选择 PowerShell，工具名与方言同步变化。显式指定 `TOPOS_SHELL` 时使用绝对路径。命令子进程使用经过过滤的环境，不直接获得宿主的模型凭证。

## 持续会话与终端行为

裸 `topos` 或不给任务的 `topos run` 进入持续会话：一句一轮，后续轮次保留历史。一次性运行完成后退出；持续会话中的单轮失败不会被误当成整场会话已经退出。

| 命令或按键              | 行为                             |
| ----------------------- | -------------------------------- |
| `/help`                 | 查看当前可用命令                 |
| `/new`                  | 归档当前会话并打开新会话         |
| `/clear`                | 只清屏，不改历史                 |
| `/model [名称]`         | 查看或切换模型，后续运行生效     |
| `/context`              | 查看用量与构成                   |
| `/ws [标识]`            | 查看或切换工作区，切换时新开会话 |
| `/exit`                 | 退出                             |
| 运行中 `Ctrl+C`         | 中断当前运行，保留会话           |
| 空闲时连续两次 `Ctrl+C` | 退出                             |
| `Ctrl+O`                | 展开或收起最近的长输出           |

插件斜杠命令与核心本地命令共用发现入口，但执行语义由贡献决定，不能概括成“所有斜杠输入都不进模型”。未注册的斜杠输入按普通文本处理，绝对路径问题不会被吞掉。

TUI 使用 Ink 的静态区保存已完成内容，活跃区只保留当前变化的集合；文本以显式结束事件收尾，工具按 `callId` 分组。增量合并后提交，运行终态及时刷新。不开备用屏，滚动交给终端 scrollback；展开输出不改持久日志。

插件事件通过 `PluginEventPresentation` 转成通用文本行，plain 与 Ink 共用呈现贡献。插件没有匹配结果或呈现失败时保留通用降级，不在渲染层按产物、团队等业务类型增加分支。

状态栏对未知事实不猜测：未声明用量口径时不合计，缺少窗口信息时不显示百分比。窗口策略与自动压缩由上下文插件负责，不由终端渲染器决定。

## 退出码

| 码  | 含义                           |
| --- | ------------------------------ |
| 0   | 成功                           |
| 1   | 运行错误                       |
| 2   | 配置或参数错误                 |
| 3   | 模型请求预算耗尽，不能当作成功 |
| 4   | 被中止                         |
| 5   | 沙箱不可用                     |

映射的唯一来源是 [exit-codes.ts](./src/exit-codes.ts)，分派层返回被调用方的结果。插件命令负责自身的参数错误与执行回执；脚本不要只检查有没有错误文案。

## 现场导出

```sh
topos report <runId>
topos report <runId> --out ./report.json
```

运行索引由 core 维护。导出包含日志、版本、沙箱事实、白名单配置与工作区文件清单；文件正文只有显式加 `--include-files` 才包含。跨度信息按实际可获得的记录处理，不能把没有记录描述成“零次执行”。

导出是可检查的纯文本 JSON。结构白名单、已知凭证替换和路径根替换共同脱敏；未知字段不会原样进入归档。发送前仍应检查文件，尤其是显式包含的正文。查不到运行与索引损坏应得到不同的诊断。

## 分层与协议验证

| 目录                         | 职责                                   |
| ---------------------------- | -------------------------------------- |
| [commands](./src/commands)   | 配置、核心命令、插件服务适配与运行装配 |
| [transport](./src/transport) | 帧、编解码、同进程与 stdio 管道        |
| [view](./src/view)           | 协议到通用呈现模型的翻译               |
| [render](./src/render)       | Ink 组件与呈现状态，不决定运行策略     |
| [repl](./src/repl)           | 持续会话、输入与本地命令               |
| [report](./src/report)       | 现场导出与脱敏                         |

默认同进程传输也经过完整 JSON-lines 编解码，两端的通道类型是字符串，不直传可变对象。这样才能真实验证字段序列化、未知事件降级、版本拒收与重连语义，而不是只验证函数调用。

协议 v1 已冻结。历史 CLI 设计与验收记录见 [CLI 设计](../../openspec/changes/topos-cli/design.md)、[持续会话设计](../../openspec/changes/topos-cli-repl/design.md)；它们不是当前平台通过次数或未完成项的实时清单。

## 开发与验证

运行时依赖包括 core、builtin catalog、预制专家资产、doctor，以及 Ink/React；准确清单与版本见 [package.json](./package.json)。不引入替代 Topos 循环的 agent 编排框架，也不靠命令框架维护第二份插件分派。

```sh
pnpm -F @topos/cli test
pnpm -F @topos/cli test:coverage
pnpm -F @topos/cli typecheck
pnpm -F @topos/cli lint
pnpm -F @topos/cli build
pnpm -F @topos/cli test:live
```

默认测试包含真实子进程传输与插件 Wire，不调用收费端点。`test:live` 需要真实端点配置，会联网并消耗用量；跳过不算端点验证。平台支持应以目标系统上的新鲜运行结果为准，不能把构造的 Windows 数据测试当成 Windows 实机通过。

依赖与层级门禁位于 [test/package](./test/package)。仓库没有常规 push/PR 触发的全套质量 CI；[桌面发版流程](../../.github/workflows/desktop-release.yml) 另有 lint/typecheck/test 门禁，不能把发版验证当作每次 PR 的自动验证。
