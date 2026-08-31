/**
 * `@topos/doctor`：**这台机器行不行，以及下一步该干什么**。
 *
 * ## 为什么是一个独立的包
 *
 * `topos doctor` 的三项探测本身很扎实（端点真发一次请求、沙箱真调一次 `confine`
 * 拿回后端与强制档位、技能真去列目录），问题只在于它住在 `topos-cli` 里，桌面
 * 一行也用不上。它自己的注释把风险写死了：「**同一份探测，两个消费者**——自检说
 * partial 而归档说 full 是最能误导人的那种不一致，而两处各写一遍探测正是它的来路」。
 *
 * ## 为什么切成两个子路径
 *
 * **app 跑在 webview 里，没有 `spawn`、没有文件系统，探测不了任何东西。**
 *
 * ```
 * @topos/doctor        类型 + 纯函数（facts → 人话、判断）。零 Node 依赖，app 可用
 * @topos/doctor/node   真探测（发请求、confine、列技能目录）。只有 cli / host 引
 * ```
 *
 * 依赖方向 `core ← doctor ← {cli, host, app}`，无环。
 *
 * ## 什么不在这里
 *
 * **设置解析不进这个包。** 命令行的配置来自环境变量 + 配置文件，桌面的来自
 * `config.json` 里的模型档案——两边不可能共用，也不需要共用。共用的是**探测**，
 * 而探测函数只接受已解析好的输入。
 */
export {
  doctorVerdict,
  sandboxBelowRequirement,
  type DoctorFacts,
  type DoctorVerdict,
  type EndpointFacts,
  type SandboxFacts,
  type SettingSource,
  type SettingSources,
} from './facts.js';

export { VERDICT_LABELS, doctorReportLines } from './report.js';
export { pluginDiagnosticReports, type PluginDiagnosticReport } from './plugin-report.js';

/**
 * 失败归因：**这次运行为什么停了，以及下一步该干什么**。
 *
 * 与自检那三项探测正交——探测答的是"这台机器现在行不行"，归因答的是"刚才那一次
 * 为什么没跑成"。两者共用同一条切法：判定（`attribution.ts`，全是码）与措辞
 * （`attribution-report.ts`，全是中文）分开。
 */
export {
  FAILURE_CAUSES,
  attributeRunFailure,
  type FailureCause,
  type RunFailureAttribution,
  type RunFailureInput,
} from './attribution.js';

export { failureRemedyOf, type FailureRemedy } from './attribution-report.js';
