/**
 * **两端共享的落点名。**
 *
 * 这些字面量既要被运行时用来读写文件，也要被界面用来告诉用户"你的配置在哪"。
 * 而界面（浏览器端）只引得到 `@topos/core/protocol`——`@topos/core` 那一侧带着
 * `node:fs`，进不了浏览器。
 *
 * 各写一份的下场很轻但很讨厌：改了键名，运行时读的是新的，界面上显示的还是旧的，
 * 用户照着界面去找会扑空，而没有任何地方会报错。
 *
 * **这里只放名字，不放路径**：绝对路径要由宿主算（它才知道数据根在哪），
 * 界面不该自己拼。
 */

/** 系统配置：模型数组 + 工作空间登记。相对数据根。 */
export const SYSTEM_CONFIG_KEY = 'config.json';

/**
 * Windows 受限令牌启动器的**环境变量名**。
 *
 * 放这里而不是留在 `node/windows-launcher.ts` 里：它是一个**要告诉用户的名字**，
 * 正是这个模块的职责。那个启动器没配时 Windows 上的沙箱后端不可用，而那类失败的
 * 分类是 `never-ran`——第一次用命令就终止整轮运行；宿主那一刻要说的正是"去配这个"。
 *
 * 抄一份字面量抄错的后果**不报错**：沙箱照旧不可用，而用户照着一个不存在的名字
 * 配了半天——与本文件开头那句"改了键名，界面显示的还是旧的"是同一类事故。
 */
export const WINDOWS_CONFINE_ENV = 'TOPOS_WINDOWS_CONFINE_EXE';

/**
 * agent 的 shell **由用户显式指定**时的环境变量名（**绝对路径**）。
 *
 * 调用形态跟着方言走：bash 是 `<path> -c`，PowerShell 是
 * `<path> -NoLogo -NoProfile -NonInteractive -Command`。
 *
 * 与启动器同一条规矩：不去 `PATH` 里搜。能改 `PATH` 的人就能掉包这台机器上
 * 「模型的每一条命令由谁来解释」，那和掉包沙箱信任根是同一件事。
 *
 * 它是那条**显式分支**：Windows 上缺省解析到系统自带的 PowerShell，想换成别的
 * （PowerShell 7、自己装的 bash）的人在这里说出来，而不是靠运行时替他猜。
 * 命令工具的名字与调用形态跟着**解析出来的可执行文件**走，不跟着平台走。
 */
export const AGENT_SHELL_ENV = 'TOPOS_SHELL';

/**
 * 读不出来的那份系统配置存档到这里。
 *
 * 解析失败时运行时退回"还没配过"以保证客户端起得来，而它下游是**读改写**——
 * 没有这份存档，用户手改配置打错一个字符就等于永久丢掉模型档案与明文密钥。
 */
export const SYSTEM_CONFIG_DAMAGED_KEY = 'config.damaged.json';

/**
 * 资产正文的固定文件名。
 *
 * 宿主要往 `<ws>/skills/` 里装东西、要扫目录列清单，就得知道运行时按什么名字去读它。
 * 不转出的话它只能自己抄一份字面量——而抄错的后果**不报错**：装完了模型看不见，
 * 或者流程一条都列不出来。这两个名字此前正是这样被抄了四份。
 */
export const SKILL_FILE_NAME = 'SKILL.md';
export const WORKFLOW_FILE_NAME = 'WORKFLOW.md';

/** 用户级技能与专家的目录名，相对数据根。安装新的就落在这里。 */
export const USER_SKILLS_DIRNAME = 'skills';
export const USER_EXPERTS_DIRNAME = 'experts';

/**
 * **工作区里哪个目录放什么**。三个名字，一个家。
 *
 * 它们既要写进提示词（告诉模型往哪写），又要被运行时用（收录器扫 `out/`、宿主把
 * 用户上传的文件落进 `uploads/`），还要被界面显示（"这份东西在 uploads/ 里"）。
 * 抄成三份的后果不报错：改了名字，一半代码还用旧的，而两边都"正常工作"。
 *
 * 放在本模块的理由与其余落点名一字不差——界面引得到 `@topos/core/protocol`，
 * 引不到带 `node:fs` 的那一侧。
 */

/** 中间产物：草稿、脚本、日志、缓存。**交付完成后由模型自己清掉**。 */
export const DEFAULT_DRAFTS_DIRNAME = 'drafts';

/** 交付物。每轮结束被收录成产物（内容当场快照）。 */
export const DEFAULT_OUTPUT_DIRNAME = 'out';

/**
 * **用户**放进来的东西。模型不往这里写——那是别人的输入，不是它的工作面。
 * 要基于它产出，先读出来、再往 `drafts/` 或 `out/` 写。
 */
export const DEFAULT_UPLOADS_DIRNAME = 'uploads';
