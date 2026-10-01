/**
 * `@topos/plugin-app-theme` —— 桌面客户端的**外观**：主题的盘上形态、四件工具、
 * 以及它们那一节提示词。
 *
 * 它此前是 `packages/topos-host/src/` 底下的三份文件（`desktop-skins.ts` /
 * `desktop-theme-check.ts` / `desktop-theme-tools.ts`），走的是宿主的 `extraTools`
 * 那条口子。搬出来之后三件事变了：
 *
 *  1. **`extraTools` 那个字段少了一个抢占者。** 它是一个字段，技能安装与主题各写一个
 *     分支，后写的把前一个整个盖掉——本宿主真的为它栽过一次。现在主题走
 *     `toolExtensions`，那是一个数组。
 *  2. **schema 长出了四组**（`fonts` / `typeScale` / `radius` / `tones`），于是主题
 *     喂得动的不再只有 8 个 CSS 通道。等宽字体此前在 13 个 CSS 文件里各写了一遍共 23 处，
 *     完全不可调。
 *  3. **模型碰得到壁纸了**，形式是一条产物引用而不是几 MB 的 base64（见 `save.ts`）。
 *
 * ## 挡着它的那道墙，今天只剩注释
 *
 * `desktop-theme-tools.ts` 的文件头给过两条「主题工具为什么不做成插件」的理由：
 * **插件被沙箱关着写不进 `<home>/desktop/`**、**插件是子进程发不了进程内广播**。
 * 两条都写于插件还是子进程的年代。今天能力块与 core 同进程、同信任级、不进沙箱，
 * 而广播由组合根交进来的 `onApplied` 回调发——两条都不成立。
 *
 * ## 引它**不等于**装上了
 *
 * 与图像那两个插件包同一条纪律。本包一处进程级注册都没有，因此组合根必须
 * 显式做两件事，**缺一件的后果都不报错**：
 *
 *  1. `extensions: { [APP_THEME_CONFIG_KEY]: { home, ask, appearance, onApplied, hero? } }`
 *     —— 不给即整块不装；
 *  2. `toolExtensions: [appThemeToolExtension()]` —— 不给即模型改不了外观。
 *
 * ## 从前还有第三件，删了
 *
 * 那一件是「`promptDirs` 加上 `appThemePromptDir()`、`promptContext.flags` 并进
 * `appThemePromptFlags(config)`」，它带来一节 `58-app-theme.md`（装配出来 920 字符）。
 * **它整节都是四件工具描述的同义复述**——先调 `theme_list`、存下不等于用上、换外观
 * 每次都要用户当场同意、字号是另一件工具、对比度不到 4.5:1 会被拒，每一句在工具那侧
 * 都写着。系统提示词每一轮都发，工具描述也是；同一句话写两遍，付两遍钱。
 * 判据与守它的用例在 `test/no-prompt-section.test.ts`。
 *
 * ## 摘掉它会怎样
 *
 * **界面退回内置样式，而不是崩。** 宿主不给配置键时四件工具一件都不装；
 * 界面那一侧 `desktop.skin.list` 回空表，选择器里只剩五套内置样式
 * （`NATIVE_STYLES`），而主题喂的那些 CSS token 一个都不写，于是全部落回 `tokens.css`
 * 里的缺省值。这与 `preview.seam` 那条本仓唯一做对了的纪律同源：**缺省一个都不接，
 * 不接的结果是明确的降级而不是错误。**
 */
export {
  APP_THEME_CHOICES,
  APP_THEME_TOOL_NAMES,
  THEME_APPLY_TOOL_NAME,
  THEME_LIST_TOOL_NAME,
  THEME_SAVE_TOOL_NAME,
  THEME_TYPOGRAPHY_TOOL_NAME,
  TYPE_SIZE_MAX,
  TYPE_SIZE_MIN,
  type AppThemeConfig,
  type AppThemeToolName,
  type AppearancePort,
  type AppearanceSettings,
  type HeroImage,
  type HeroSource,
} from './config.js';

export {
  MAX_FONT_STACK,
  MAX_RADIUS,
  RADIUS_KEYS,
  SAFE_AREAS,
  TONE_KEYS,
  TYPE_SCALE_MAX,
  TYPE_SCALE_MIN,
  fontStackProblem,
  heroCompositionProblem,
  pickPaletteExtras,
  pickThemeExtras,
  radiusProblem,
  themeExtrasProblem,
  toneProblem,
  typeScaleProblem,
  type HeroComposition,
  type RadiusKey,
  type SafeArea,
  type ThemeExtras,
  type ThemeFonts,
  type ThemeRadius,
  type ThemeTones,
  type ToneKey,
} from './schema.js';

export {
  DESKTOP_DIRNAME,
  MAX_HERO_BYTES,
  readUserSkin,
  readUserSkins,
  removeUserSkin,
  themesRoot,
  writeUserSkin,
  type SkinRejected,
  type StoredSkin,
  type StoredSkinColors,
} from './store.js';

export {
  MIN_TEXT_CONTRAST,
  checkThemeDraft,
  contrastRatio,
  skinDraftProblem,
  type StoredSkinLookup,
  type ThemeCheck,
} from './check.js';

export { createAppThemeTools } from './tools.js';

export { heroMediaTypeOf } from './hero-media.js';

export {
  APP_THEME_CONFIG_KEY,
  appThemeConfigOf,
  appThemeToolExtension,
  type AppThemeHostConfig,
} from './runtime.js';

/** 本包的 id。装配层要点名是谁贡献了这几件工具时用它。 */
export const APP_THEME_PLUGIN_ID = '@topos/plugin-app-theme';
