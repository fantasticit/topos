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
