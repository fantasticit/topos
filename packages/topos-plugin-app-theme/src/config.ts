/**
 * 本包的**词汇表与端口**：四件工具的名字、装配要的那几样东西。
 *
 * ## 为什么是四件工具而不是一个带子命令的 `desktop_theme`
 *
 * 专家白名单按**工具名**过滤（装配层最后还要过一遍）。合成一个万能工具之后，
 * 「这个专家可以看主题但不许改」就没法表达了——而那正是白名单存在的意义。
 * 四件的权限也不同：列是只读的，另外三件都要用户当场点头。
 *
 * ## 为什么排版是**另一件工具**，不是往 `theme_apply` 上堆两个参数
 *
 * 字体与字号住在 `DesktopAppearance`（`scheme` / `font` / `typeSize` / `skinId`），
 * 与主题**正交，而且那个正交是刻意的**——换主题不带走用户自己调过的字号。
 *
 * 堆在 `theme_apply` 上的后果不是「参数多了一点」：那一件工具此后同时表达
 * 「换一整套配色」与「把字调大两号」两件事，而界面上那一条留痕（以及那一次弹窗）
 * 说不出这次到底是哪一件。分成两件，用户看到的那一问就分得清。
 *
 * 主题清单里那个 `typeScale` 是**第三件事**：它是主题给的一个**倍率**，乘在用户
 * 这个偏好上，不接管它。三者的关系写死在这里，免得下一个人把它们并成一个。
 */
import type { InputResponder } from '@topos/core';

import type { ThemesLocation } from './user-themes.js';

export const THEME_LIST_TOOL_NAME = 'theme_list';
export const THEME_SAVE_TOOL_NAME = 'theme_save';
export const THEME_APPLY_TOOL_NAME = 'theme_apply';
export const THEME_TYPOGRAPHY_TOOL_NAME = 'theme_typography';

/** 四件工具的名字。清单化那一刀（D4）要枚举它们，别处不要再抄一份数组。 */
export const APP_THEME_TOOL_NAMES = [
  THEME_LIST_TOOL_NAME,
  THEME_SAVE_TOOL_NAME,
  THEME_APPLY_TOOL_NAME,
  THEME_TYPOGRAPHY_TOOL_NAME,
] as const;

export type AppThemeToolName = (typeof APP_THEME_TOOL_NAMES)[number];

/**
 * 同意与拒绝各占一个选项。**摆放顺序是安全属性，见 `tools.ts` 的 `consented`。**
 *
 * 这里从前写着「没有默认项——回车不该等于同意」，**那句话不成立**：桌面那张选择卡
 * 有默认项，而它恒为 `choices[0]`。与 `SKILL_INSTALL_CHOICES` 同一条规矩——那句话
 * 曾经两边不一样（那边先改成拒绝在前，这边留着同意在前），现在真的一样了。
 *
 * 转出是刻意的：界面与用例都得按同一个 id 认人，抄一份字面量过去，改名那天工具会在
 * 「用户明明点了同意」的情况下拒绝换主题。
 */
export const APP_THEME_CHOICES = { yes: 'apply', no: 'reject' } as const;

/**
 * 客户端外观里**本包碰得到的那几项**。
 *
 * 它是宿主 `config.json` 的一个子集，而不是那份文件本身：那里还躺着用户名、
 * 上次选中的工作区、要不要自动压缩——本包一个都不该认识。
 */
export interface AppearanceSettings {
  readonly scheme?: 'light' | 'dark' | undefined;
  readonly font?: string | undefined;
  readonly typeSize?: number | undefined;
  readonly skinId?: string | undefined;
  /**
   * 后加的四格，与界面「外观」页那几行一一对应。**必须与宿主的 `DesktopAppearance`
   * 保持同形**：这个接口是那份配置的子集，少一格就意味着模型改完之后读不回来，
   * 于是它会以为没生效、再改一遍。
   */
  readonly monoFont?: string | undefined;
  readonly codeSize?: number | undefined;
  readonly motion?: 'system' | 'reduce' | undefined;
  readonly fontSmoothing?: boolean | undefined;
}

/**
 * 读写那几项的端口。**由组合根交进来**，本包不认识 `config.json` 的形状。
 *
 * `write` 约定是**合并**：只带这次要改的项，别的原样留着。整份覆盖的话，一次换肤
 * 会把用户调过的字号悄悄抹回缺省——那正是本包存在的那个正交要防的事。
 */
export interface AppearancePort {
  read(): AppearanceSettings;
  write(patch: AppearanceSettings): void;
}

/** 一张图的字节与它的媒体类型。与图像那两个插件包的 `ImageBytes` 同形，刻意不共享类型：包与包之间没有依赖，共享一个类型就得造一条。 */
export interface HeroImage {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
}

/**
 * 把模型给的那条壁纸引用**变成字节**。
 *
 * **由组合根交进来，本包一个字节都不自己读**：引用指向的是工作区里的一个落点，
 * 而「这个路径读不读得」由 `guardReadPath` 答——那是全仓唯一一处，不该在插件里
 * 再写一遍 `path.resolve` + `startsWith`（视觉那个包从子进程搬进来时消灭的正是这个）。
 *
 * 取不到回 `undefined`，不抛：那是一个结果（模型写错了路径），不是异常。
 * **整个端口缺省也是合法的**——那时 `hero` 这一项对模型不可用，而它是一次说得清的
 * 降级：工具会明说「这台机器上接不了壁纸」，不是崩，也不是安静地存下一份没图的主题。
 */
export type HeroSource = (ref: string) => Promise<HeroImage | undefined>;

/**
 * 字号的上下闸（像素）。
 *
 * **与界面那一侧的 `clampTypeSize` 同一对数**，而两处各写一遍是刻意的：`@topos/app`
 * 跑在 webview 里，它与本包之间没有、也不该有依赖。真正防漂移的是「越界即拒」
 * 这条行为本身——界面那边是夹紧（用户拖滑块），这边是拒绝（模型给的数要说得清）。
 */
export const TYPE_SIZE_MIN = 10;
export const TYPE_SIZE_MAX = 32;

/**
 * 代码字号的上下限。**比正文那一档窄**：代码再小就不是"紧凑"而是读不了，
 * 而它又不该大到把代码块撑成正文。与界面那一侧的 `CODE_SIZE_STEPS` 同一区间。
 */
export const CODE_SIZE_MIN = 10;
export const CODE_SIZE_MAX = 20;

/**
 * 本包的装配开关。**给一份即装上**，四件工具一起在。
 *
 * `hero` 单独可缺省（见 `HeroSource`）；别的都是必给——没有 `ask` 就不该注册这几件
 * 工具（与 `skill_install` 同规矩），没有 `onApplied` 的话用户得重启客户端才看得见
 * 模型改了什么，而在那之前屏幕上没有任何东西说「改成功了」。
 */
export interface AppThemeConfig {
  /** 主题目录的落点（平台 `dataDir`，含上一代落点的搬家）。 */
  readonly themes: ThemesLocation;
  readonly ask: InputResponder;
  readonly appearance: AppearancePort;
  readonly onApplied: () => void;
  readonly signal?: AbortSignal | undefined;
  readonly hero?: HeroSource | undefined;
}
