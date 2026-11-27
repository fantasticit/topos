/**
 * 桌面宿主**自己的**配置：`<数据根>/desktop/config.json`。
 *
 * ## 为什么与命令行分开
 *
 * 数据根共用没有争议——同一台机器一份数据。但"这个客户端以谁的身份打开"
 * 是它自己的事：让它跟着命令行向导写的引导文件走，等于 app 的行为被另一个
 * 宿主的配置决定，而那是两个独立的工作台。
 *
 * 与 `cli/config.json` 摆在对称的位置（各自一个命名空间），谁也不读谁的。
 *
 * ## 为什么是 `fs` 直读而不是 `DocStore`
 *
 * 它在**开任何东西之前**就要读到：用户名决定工作区上下文落在哪个用户目录下，
 * 而 `DocStore` 是那之后才装配的。这与引导文件同一条理由。
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { desktopBehaviorOf, type DesktopBehavior } from './desktop-behavior.js';

export const DESKTOP_CONFIG_DIRNAME = 'desktop';
export const DESKTOP_CONFIG_FILENAME = 'config.json';

/** 只给属主读写，与其余落在数据根里的东西同一档。 */
const OWNER_ONLY = 0o600;

export interface DesktopAppearance {
  readonly scheme?: 'light' | 'dark' | undefined;
  readonly schemePreference?: 'light' | 'dark' | 'system' | undefined;
  readonly font?: string | undefined;
  readonly typeSize?: number | undefined;
  readonly skinId?: string | undefined;
  /** 等宽字体。界面那一侧用户挑得动，主题给的只是缺省。 */
  readonly monoFont?: string | undefined;
  /** 代码块与差异视图的基准字号，与界面字号分开记。 */
  readonly codeSize?: number | undefined;
  /** 减少动态效果：跟随系统，或用户要求一律减少。 */
  readonly motion?: 'system' | 'reduce' | undefined;
  /** 字体平滑（macOS 原生抗锯齿）。 */
  readonly fontSmoothing?: boolean | undefined;
  readonly reduceTransparency?: boolean | undefined;
}

export type DesktopComposerSendShortcut = 'enter' | 'modifier-enter';

export interface DesktopConfig extends DesktopBehavior {
  /** 用户目录名。缺省即内置默认。 */
  readonly user?: string | undefined;
  /**
   * **用户希望被怎么称呼**。与 `user` 是两件事：那个是数据落在哪个目录下的作用域名，
   * 改它等于换一个人；这个只是称呼，改它谁的数据都不动。
   *
   * 它同时是"引导走没走完"的判据之一（`Onboarding`），并由 `user-prompt.ts` 写成
   * 一节提示词——只存在配置里的话，那一步就是白问的。
   */
  readonly displayName?: string | undefined;
  /**
   * **称呼这一问已经问过了**——用户答了，或者他明说不填。
   *
   * 只有这一步配得上一个标记，另外两步（工作区、模型）不行。区别在于**缺了会怎样**：
   * 没有工作区与模型时客户端事实上不能用，那时记一个"走过引导了"，用户会掉进一个
   * 发消息就报错、而错误与"你还没配模型"之间毫无联系的界面——所以那两步的判据必须
   * 是数据本身。而没有称呼只是换一种口吻，什么都不耽误。
   *
   * 不记它的代价是实测的：点了「跳过」只活在内存里，下次开机又是一整屏引导挡在前面，
   * 唯一出口还是「跳过」——永远如此。
   */
  readonly nameSkipped?: boolean | undefined;
  /** 上次选中的工作区。**app 自己的状态**，不读命令行的 `cli/selection.json`。 */
  readonly workspaceId?: string | undefined;
  readonly appearance?: DesktopAppearance | undefined;
  /** 输入框使用哪一种按键方式发送消息。缺省由客户端保持兼容行为。 */
  readonly composerSendShortcut?: DesktopComposerSendShortcut | undefined;
  /**
   * **要不要在逼近上下文上限时自动压缩历史。缺省开**（见 `autoCompactEnabled`）。
   *
   * 这一档从前是环境变量 `TOPOS_CONTEXT_AUTO_COMPACT`，而且**不拨即关**。桌面
   * 客户端的用户不会去设环境变量，于是那一档等于永远关着：压力一直在检测，
   * 检测到了却什么都不做，撞上限就是撞上限。
   *
   * 搬到这里之后它仍然是"用户说了算"，只是极性反过来：缺省压，关得掉。而当初把它
   * 默认关掉的顾虑（压缩会**改写模型看到的历史**，一次升级把它打开等于所有既有会话
   * 被悄悄折叠）由另外两件事扛住：压缩发生时转录里有一条 `topos.context.compacted`
   * 说得出来（`notice-fields.ts` 照常摆出来，它不在静默名单里），以及这一格关得掉。
   *
   * **欠账**：宿主这一侧的两条路都通了（读走 `desktop.settings`，写走
   * `desktop.remember-auto-compact`），但 `@topos/app` 的设置界面上**还没有那一格
   * 勾选框**——今天要关掉它只能手改这份 `config.json`。记在
   * `openspec/changes/topos-sandbox-consent/proposal.md` 的已知口子里。
   */
  readonly autoCompact?: boolean | undefined;
  /** 后台只生成待审核候选；缺省关闭，只有显式 true 才启用。 */
  /** 锁屏后阻止设备因空闲进入睡眠。缺省关闭，只有显式 true 才启用。 */
  readonly keepAwake?: boolean | undefined;
  /** 是否发送任务状态的桌面通知。缺省开启，只有显式 false 才关闭。 */
  readonly clientNotifications?: boolean | undefined;
}

export function keepAwakeEnabled(config: DesktopConfig): boolean {
  return config.keepAwake === true;
}

export function clientNotificationsEnabled(config: DesktopConfig): boolean {
  return config.clientNotifications !== false;
}

export function writeDesktopBoolean(
  home: string,
  key: 'keepAwake' | 'clientNotifications',
  enabled: boolean,
): Readonly<Record<string, boolean>> {
  writeDesktopConfig(home, { [key]: enabled });
  return { [key]: enabled };
}

/**
 * 这一档到底开着没有。**只有显式的 `false` 才算关过**——没设过、或者手改坏了，
 * 一律当开。
 *
 * 极性写在这一个函数里而不是在每个读它的地方写一次 `!== false`：这种"缺省是哪一边"
 * 的判断散开之后，迟早有一处写成 `=== true`，而那一处的现象是"这台机器再也不压缩了"，
 * 没有任何东西会报错。
 */
export function autoCompactEnabled(config: DesktopConfig): boolean {
  return config.autoCompact !== false;
}

export function desktopConfigFile(home: string): string {
  return path.join(home, DESKTOP_CONFIG_DIRNAME, DESKTOP_CONFIG_FILENAME);
}

function nonBlank(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * 读配置。**读不到、坏了一律当作没配**——一个打不开的客户端没法用来修好
 * 它自己的配置。
 */
export function readDesktopConfig(home: string): DesktopConfig {
  return desktopConfigOf(rawDesktopConfig(home));
}

/** 从盘上原样对象挑出认识且类型合法的那几格；其余一律忽略。 */
function desktopConfigOf(raw: Readonly<Record<string, unknown>>): DesktopConfig {
  try {
    const parsed = raw as {
      user?: unknown;
      displayName?: unknown;
      nameSkipped?: unknown;
      workspaceId?: unknown;
      appearance?: unknown;
      autoCompact?: unknown;
      composerSendShortcut?: unknown;
      keepAwake?: unknown;
      clientNotifications?: unknown;
    };
    const appearance = appearanceOf(parsed.appearance);
    return {
      ...desktopBehaviorOf(raw),
      ...(nonBlank(parsed.user) === undefined ? {} : { user: nonBlank(parsed.user) }),
      ...(nonBlank(parsed.displayName) === undefined
        ? {}
        : { displayName: nonBlank(parsed.displayName) }),
      // 只认 `true`：坏字段当作没问过，方向是"再问一遍"而不是"永远不问"。
      ...(parsed.nameSkipped === true ? { nameSkipped: true } : {}),
      ...(nonBlank(parsed.workspaceId) === undefined
        ? {}
        : { workspaceId: nonBlank(parsed.workspaceId) }),
      ...(appearance === undefined ? {} : { appearance }),
      // 只认布尔：`"no"` 那样的手改值当作没设过，方向是"照压"而不是"永远不压"。
      ...(typeof parsed.autoCompact === 'boolean' ? { autoCompact: parsed.autoCompact } : {}),
      ...(parsed.composerSendShortcut === 'enter' ||
      parsed.composerSendShortcut === 'modifier-enter'
        ? { composerSendShortcut: parsed.composerSendShortcut }
        : {}),
      ...(typeof parsed.keepAwake === 'boolean' ? { keepAwake: parsed.keepAwake } : {}),
      ...(typeof parsed.clientNotifications === 'boolean'
        ? { clientNotifications: parsed.clientNotifications }
        : {}),
    };
  } catch {
    return {};
  }
}

/**
 * 写配置。**合并而不是覆盖**：只记一次工作区选择的调用不该把用户名抹掉——
 * 那会让下次启动悄悄换一个用户目录。
 */
function appearanceDetailsOf(input: Record<string, unknown>): DesktopAppearance {
  const codeSize =
    typeof input.codeSize === 'number' && Number.isFinite(input.codeSize)
      ? input.codeSize
      : undefined;
  const monoFont = nonBlank(input.monoFont);
  return {
    ...(monoFont === undefined ? {} : { monoFont }),
    ...(codeSize === undefined ? {} : { codeSize }),
    ...(input.motion === 'system' || input.motion === 'reduce' ? { motion: input.motion } : {}),
    ...(typeof input.fontSmoothing === 'boolean' ? { fontSmoothing: input.fontSmoothing } : {}),
  };
}

function appearanceOf(value: unknown): DesktopAppearance | undefined {
  if (value === null || typeof value !== 'object') {
    return undefined;
  }
  const input = value as Record<string, unknown>;
  const scheme = input.scheme === 'light' || input.scheme === 'dark' ? input.scheme : undefined;
  const typeSize =
    typeof input.typeSize === 'number' && Number.isFinite(input.typeSize)
      ? input.typeSize
      : undefined;
  const appearance: DesktopAppearance = {
    ...(scheme === undefined ? {} : { scheme }),
    ...(input.schemePreference === 'light' ||
    input.schemePreference === 'dark' ||
    input.schemePreference === 'system'
      ? { schemePreference: input.schemePreference }
      : {}),
    ...(nonBlank(input.font) === undefined ? {} : { font: nonBlank(input.font) }),
    ...(typeSize === undefined ? {} : { typeSize }),
    ...(nonBlank(input.skinId) === undefined ? {} : { skinId: nonBlank(input.skinId) }),
    ...appearanceDetailsOf(input),
    ...(typeof input.reduceTransparency === 'boolean'
      ? { reduceTransparency: input.reduceTransparency }
      : {}),
  };
  return Object.keys(appearance).length === 0 ? undefined : appearance;
}

/**
 * 称呼这一项怎么并。**空白视同清空**，而"没传"是不动它——两者不能混：
 * 前者是用户把名字删了，后者是这次调用根本不关心称呼（比如只记一次工作区选择）。
 */
function displayNamePatch(value: string | undefined): { displayName?: string | undefined } {
  if (value === undefined) {
    return {};
  }
  return { displayName: nonBlank(value) };
}

/**
 * 盘上那份的原样对象。**写回时垫在最底下**：读取只认识的那几格之外，盘上可能还有
 * 已移除特性留下的字段（例如桌宠的显隐、选择、倍率与独立运行，design §23.28）。
 * 它们是用户数据，宿主不再读，但也不该因为一次无关的写入被悄悄抹掉。
 *
 * 同理，**类型非法的已知字段**（例如手改成 `"keepAwake": "yes"`）也原样留在盘上：读取时它
 * 照旧被忽略，直到某次写入给这一格一个合法值把它盖掉。读与写只读一次盘，`current` 由同一份
 * 原样对象推导，两次读之间不存在被别的写者插入的窗口。
 */
function rawObjectOf(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function rawDesktopConfig(home: string): Readonly<Record<string, unknown>> {
  try {
    return rawObjectOf(JSON.parse(fs.readFileSync(desktopConfigFile(home), 'utf8')));
  } catch {
    return {};
  }
}

export function writeDesktopConfig(home: string, patch: DesktopConfig): void {
  const file = desktopConfigFile(home);
  const raw = rawDesktopConfig(home);
  const current = desktopConfigOf(raw);
  const appearance =
    patch.appearance === undefined
      ? current.appearance
      : { ...current.appearance, ...patch.appearance };
  const rawAppearance = rawObjectOf(raw.appearance);
  const merged = {
    ...raw,
    ...current,
    ...patch,
    // 全是空格的称呼当作"没填"：写进去之后模型会收到一节空称呼的提示词。
    ...displayNamePatch(patch.displayName),
    appearance:
      appearance === undefined && Object.keys(rawAppearance).length === 0
        ? undefined
        : { ...rawAppearance, ...appearance },
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(merged, null, 2)}\n`, {
      encoding: 'utf8',
      mode: OWNER_ONLY,
      flag: 'wx',
    });
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) {
      fs.unlinkSync(temporary);
    }
  }
}
