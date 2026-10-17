import type { CountMap, SessionStats } from '@topos/core/observability';
import type { DoctorFacts } from '@topos/doctor';

export interface StatsOverview {
  /** 扫过几个工作区。 */
  readonly workspaces: number;
  /**
   * **用户开的对话数**，不含派生运行与成员那些派生会话。
   *
   * 与 `stats.sessions` **是两个数字，别合并**：前者答的是"我聊过多少次"，后者是
   * 日志的份数（派出去的一样烧了 token）。合成一个的下场是二选一都错。
   */
  readonly conversations: number;
  /**
   * 这次扫描**有几份日志没读出来**。
   *
   * 读不出来的会话在遍历时被静默跳过，于是「对话次数 16」而「会话总数 9」，token、
   * 热力图、连续天数全部偏小——**而资料页正好有一句"这两个数字本来就该不等"的说明**，
   * 真正的数据缺失被一句合理的解释盖住了。界面据它把那些数字标成下界。
   *
   * **缺席 = 宿主没报**（老宿主），那时说不出"全读到了"；`0` 才是"一份都没漏"。
   * 把前者当成后者，正是 design D8 里"缺失伪装成数值"的那一类。
   */
  readonly unreadable?: number;
  readonly stats: SessionStats;
  /**
   * 插件登记的排行卡（G5）：标题由 owner 在 manifest 登记、次数从日志折出，宿主按目录配好。
   * **缺席 = 宿主没报**（老宿主），那时一张都不画。
   */
  readonly metrics?: readonly MetricPanel[] | undefined;
}

/** 一张插件登记的排行卡。宿主不认识键与标签的含义，界面也不认识。 */
export interface MetricPanel {
  readonly pluginId: string;
  readonly key: string;
  readonly title: string;
  readonly count: number;
  readonly labels: CountMap;
}

/**
 * 自检的事实，**外加按平台分叉的那段沙箱说明**。
 *
 * `sandboxRemedy` 不在 `DoctorFacts` 里，因为它是**部署知识**：Windows 要一个受限
 * 令牌启动器、macOS 是 seatbelt、Linux 是 bwrap/Landlock。app 跑在 webview 里，
 * **拿不到平台**，所以这句话只能由宿主带过来（`topos-host/src/doctor-check.ts`）。
 * 归因那一侧只立了 `needsPlatformSandboxRemedy` 这个标志，接不上就等于用户读到
 * "沙箱没起来"却不知道这台机器上该装什么。
 */
export interface DoctorReport {
  readonly facts: DoctorFacts;
  /** 宿主没带这段话时是空串——**不在界面里编一句**，那会把另一个平台的话说给这台机器。 */
  readonly sandboxRemedy: string;
}
