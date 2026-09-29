import type {
  AppearanceSnapshot,
  PreferenceAction,
  StoredAppearance,
} from '@/features/preferences/model/preferences-state.js';
import type { HostBridge } from '../../../platform/host/host-bridge.js';
import {
  isChannelHex,
  isSurfaceHex,
  nativeSkinOf,
  type SkinComposition,
  type SkinManifest,
} from '../../../shared/theme/skin.js';
import type { ComposerSendShortcut } from '../model/composer-shortcut.js';
import {
  desktopPetMotionProfileOf,
  type InstalledDesktopPet,
} from '@topos/plugin-desktop-pet/browser';
import { isDesktopPetScale } from '@/shared/lib/desktop-pet-scale.js';

let composerShortcutHydrationRequestId = 0;

/**
 * **两条 RPC 同等对待：读不出来就抛。**
 *
 * 这里曾经是 `.catch(() => [])`。那一手把"宿主没应答"和"盘上一套主题都没有"
 * 折成同一个值，而下游分不出来：空清单一路走到 `dispatch({type:'skins'})`，
 * 选择器里所有用户主题当场消失（`mergeSkins` 只保住正用着的那一张），界面上
 * 没有一个字，也没有重试。同一个函数里 `desktop.settings` 从来就是抛的——
 * 一类失败两套处置，迟早有人照着错的那一半再抄一次。
 *
 * 抛出去的代价是这一轮外观不生效，收益是**清单一个字节都没动**（`skins` 动作
 * 根本没发），且失败从调用方既有的 `onError` 出口露头。
 */
export async function pullAppearance(
  bridge: HostBridge,
  dispatch: (action: PreferenceAction) => void,
): Promise<{ listed: readonly string[] }> {
  composerShortcutHydrationRequestId += 1;
  const requestId = composerShortcutHydrationRequestId;
  dispatch({ type: 'begin-composer-send-shortcut-hydration', requestId });
  // 两次读盘互不依赖，同时发出去；设置先回来就先把快捷键落地，不等皮肤清单。
  const listing = settled(bridge.call('desktop.skin.list'));
  const petListing = settled(bridge.call('desktop.pet.list'));
  const stored = await bridge.call('desktop.settings');
  const composerSendShortcut = composerSendShortcutOf(stored);
  dispatch({ type: 'hydrate-composer-send-shortcut', requestId, shortcut: composerSendShortcut });
  const settings = asSettings(stored);
  const skins = asSkins(await listing);
  dispatch({ type: 'pets', pets: asPets(await petListing) });
  dispatch({ type: 'hydrate-appearance', skins, appearance: settings });
  return { listed: skins.map((skin) => skin.id) };
}

/**
 * 宿主说外观变了：**照盘上的来**。
 *
 * 与 `pullAppearance` 是两件事，不能合成一个：灌回那条路刻意有一道守卫
 * （`hydrateAppearance` 里的 `state.skin.origin === 'user'`），防的是"刚传完图、
 * 一次晚到的灌回把它冲掉"。而这一条推送**本身就是从盘上发起的**——模型改了配置、
 * 用户点了头，此刻盘上那份才是权威的。走灌回的话，正用着一套用户皮肤的人会看到
 * 模型说换好了而屏幕纹丝不动。
 *
 * 所以这里走 `skin` / `scheme` 两个动作：它们是"用户在设置里点了一下"的那条路，
 * 无条件采纳，也顺手把这套皮肤并进选择器的清单。
 */
export async function adoptAppearance(
  bridge: HostBridge,
  dispatch: (action: PreferenceAction) => void,
): Promise<{ listed: readonly string[] }> {
  const listing = settled(bridge.call('desktop.skin.list'));
  const petListing = settled(bridge.call('desktop.pet.list'));
  const settings = asSettings(await bridge.call('desktop.settings'));
  // 读不出来就抛，理由见 `pullAppearance`。这一条比那一条更要紧：推送**没有第二次
  // 机会**（`pullAppearance` 至少还会随重连再灌一遍），静默清空之后就那样了。
  const skins = asSkins(await listing);
  dispatch({ type: 'pets', pets: asPets(await petListing) });
  /*
   * **先把清单本身重读一遍。**
   *
   * 推送不只来自"模型换了主题"：宿主也看着 `<home>/desktop/themes`，用户在文件
   * 管理器里拷一份主题进去同样播这一条。而那一刻盘上记着的 `skinId` 一个字都没变
   * ——只认下面那半段的话，信封收到了、盘上也有了，选择器里还是没有它，仍旧要重启。
   */
  dispatch({ type: 'skins', skins });
  const skin =
    settings.skinId === undefined
      ? undefined
      : (skins.find((entry) => entry.id === settings.skinId) ?? nativeSkinOf(settings.skinId));
  if (skin !== undefined) {
    dispatch({ type: 'skin', skin });
  }
  /*
   * **明暗在皮肤之后发**：选皮肤那个动作会把明暗跟着皮肤设一遍，而盘上记着的
   * 那个才是最终说了算的——用户可以在一套浅色皮肤上开深色。顺序反了的话，
   * "只切明暗"这条路会被随后的皮肤动作覆盖回去。
   */
  if (settings.scheme !== undefined) {
    dispatch({ type: 'scheme', scheme: settings.scheme });
  }
  /*
   * **排版那几格也要落下去。**
   *
   * 这里此前只派发皮肤与明暗，于是模型调用 `theme_typography` 之后：盘上记住了、
   * 宿主播了这一条、界面重读了配置——**而屏幕纹丝不动**，要等下一次冷启动
   *（`pullAppearance` 那条路才会灌回排版）。插件那一侧的注释写着这条广播是
   * 「界面当场跟着变的唯一出口」，它当时只兑现了一半。
   *
   * 走 `appearance` 动作（用户在设置里拨一下是同一条路），字段缺席即不动那一格。
   */
  const typography = {
    ...(settings.font === undefined ? {} : { font: settings.font }),
    ...(settings.typeSize === undefined ? {} : { typeSize: settings.typeSize }),
    ...(settings.monoFont === undefined ? {} : { monoFont: settings.monoFont }),
    ...(settings.codeSize === undefined ? {} : { codeSize: settings.codeSize }),
    ...(settings.motion === undefined ? {} : { motion: settings.motion }),
    ...(settings.fontSmoothing === undefined ? {} : { fontSmoothing: settings.fontSmoothing }),
  };
  if (Object.keys(typography).length > 0) {
    dispatch({ type: 'appearance', appearance: typography });
  }
  if (settings.petVisible !== undefined) {
    dispatch({ type: 'pet-visibility', visible: settings.petVisible });
  }
  if (settings.petScale !== undefined) {
    dispatch({ type: 'pet-scale', scale: settings.petScale });
  }
  return { listed: skins.map((entry) => entry.id) };
}

export async function pushAppearance(bridge: HostBridge, state: AppearanceSnapshot): Promise<void> {
  if (state.skin.origin === 'user') {
    await bridge.call('desktop.skin.save', { ...state.skin });
  }
  await bridge.call('desktop.remember-appearance', {
    scheme: state.scheme,
    font: state.font,
    typeSize: state.typeSize,
    skinId: state.skin.id,
    monoFont: state.monoFont,
    codeSize: state.codeSize,
    motion: state.motion,
    fontSmoothing: state.fontSmoothing,
    petVisible: state.petVisible,
    selectedPetId: state.selectedPetId,
    petScale: state.petScale,
  });
}

function petScalePatch(value: unknown): Pick<StoredAppearance, 'petScale'> {
  return isDesktopPetScale(value) ? { petScale: value } : {};
}

function asSettings(value: unknown): StoredAppearance {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const appearance = (value as { appearance?: unknown }).appearance;
  if (typeof appearance !== 'object' || appearance === null) {
    return {};
  }
  const row = appearance as Record<string, unknown>;
  return {
    ...(row.scheme === 'light' || row.scheme === 'dark' ? { scheme: row.scheme } : {}),
    ...(typeof row.font === 'string' ? { font: row.font } : {}),
    ...(typeof row.typeSize === 'number' ? { typeSize: row.typeSize } : {}),
    ...(typeof row.skinId === 'string' ? { skinId: row.skinId } : {}),
    ...(typeof row.monoFont === 'string' ? { monoFont: row.monoFont } : {}),
    ...(typeof row.codeSize === 'number' ? { codeSize: row.codeSize } : {}),
    ...(row.motion === 'system' || row.motion === 'reduce' ? { motion: row.motion } : {}),
    ...(typeof row.fontSmoothing === 'boolean' ? { fontSmoothing: row.fontSmoothing } : {}),
    ...(typeof row.petVisible === 'boolean' ? { petVisible: row.petVisible } : {}),
    ...(typeof row.selectedPetId === 'string' ? { selectedPetId: row.selectedPetId } : {}),
    ...petScalePatch(row.petScale),
  };
}

function hasPetVersionField(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const row = value as Record<string, unknown>;
  return (
    Object.hasOwn(row, 'version') ||
    Object.hasOwn(row, 'schemaVersion') ||
    Object.hasOwn(row, 'spriteVersionNumber')
  );
}

function hasVersionedMotion(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const motion = value as Record<string, unknown>;
  return (
    hasPetVersionField(motion) ||
    (Array.isArray(motion.actions) && motion.actions.some((action) => hasPetVersionField(action)))
  );
}

function asPets(value: unknown): InstalledDesktopPet[] {
  return (Array.isArray(value) ? value : []).flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) {
      return [];
    }
    const row = entry as Record<string, unknown>;
    if (
      hasPetVersionField(row) ||
      hasVersionedMotion(row.motion) ||
      typeof row.id !== 'string' ||
      typeof row.name !== 'string' ||
      typeof row.description !== 'string' ||
      typeof row.spritesheet !== 'string'
    ) {
      return [];
    }
    const motion = desktopPetMotionProfileOf(row.motion);
    if (motion === undefined) {
      return [];
    }
    return [
      {
        id: row.id,
        name: row.name,
        description: row.description,
        spritesheet: row.spritesheet,
        origin: 'user' as const,
        columns: 8 as const,
        rows: 11 as const,
        cellWidth: 192 as const,
        cellHeight: 208 as const,
        motion,
      },
    ];
  });
}

function composerSendShortcutOf(value: unknown): ComposerSendShortcut | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const shortcut = (value as Record<string, unknown>).composerSendShortcut;
  return shortcut === 'enter' || shortcut === 'modifier-enter' ? shortcut : undefined;
}

function asSkins(value: unknown): SkinManifest[] {
  return (Array.isArray(value) ? value : []).flatMap((row) => {
    const skin = asSkin(row);
    return skin === undefined ? [] : [skin];
  });
}

function asSkin(value: unknown): SkinManifest | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  const colors = row.colors;
  if (typeof colors !== 'object' || colors === null) {
    return undefined;
  }
  const palette = colors as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    typeof row.name !== 'string' ||
    (row.appearance !== 'light' && row.appearance !== 'dark') ||
    !isColor(palette.accent) ||
    !isColor(palette.secondary) ||
    !isPanelColor(palette.surface) ||
    !isColor(palette.text)
  ) {
    return undefined;
  }
  return {
    schemaVersion: 1,
    id: row.id,
    name: row.name,
    origin: 'user',
    appearance: row.appearance,
    hero: typeof row.hero === 'string' ? row.hero : null,
    colors: {
      accent: palette.accent,
      secondary: palette.secondary,
      surface: palette.surface,
      text: palette.text,
      // 可选通道**逐项挑，坏的一项当没给**——与下面那四组同一条：一个填错的第二
      // 强调色让整套主题不显示，比让它落回主色坏得多。写法同样要认得出，理由与
      // 必填那四个一样（都进 `parseHex`），只是处置反过来：这一格有缺省可落。
      ...(isColor(palette.accentAlt) ? { accentAlt: palette.accentAlt } : {}),
    },
    ...asExtras(row),
  };
}

/**
 * **必填那四个色：写法认不出的整套主题不显示，不走「当没给」。**
 *
 * 与本文件里其余几处刻意不同形。可选的那些（色调、构图、`accentAlt`）都有明确的
 * 降级——丢掉一格，界面落回缺省。这四个没有可落回的缺省：它们是 `skinToChannels`
 * 的全部输入，缺一个就什么都算不出，于是唯一诚实的结果是这一套读不出来。
 *
 * 判据与解析共用一份（`isChannelHex` / `isSurfaceHex`），理由见那两个函数：写成
 * 两份的话，某天放宽了一侧，另一侧会在「问过说行」之后照样抛。
 */
function isColor(value: unknown): value is string {
  return typeof value === 'string' && isChannelHex(value);
}

/** 面板色宽一档：六位之外还收八位（末两位是 alpha），判据在 `isSurfaceHex`。 */
function isPanelColor(value: unknown): value is string {
  return typeof value === 'string' && isSurfaceHex(value);
}

/**
 * 主题的排版与色调那四组。**逐项挑，坏的一项当没给**。
 *
 * 挑而不是整块 `as`：这份 JSON 走的是一条 JSON-RPC，而它的源头是**盘上一份用户可写
 * 的 `theme.json`**——宿主那一侧已经拒过一次不合规的，但界面这一层不该建立在
 * 「上游一定校验过」之上。一个坏掉的 `radius` 让整套主题不显示，比让那一档落回缺省
 * 坏得多。
 *
 * **值本身不在这里校验**（分号、越界、非整数那些）：那是宿主与插件那一层的事，
 * 而在这里再写一遍就是同一件事两份实现然后漂移。这里只答「是不是那个类型」。
 *
 * **色调是唯一的例外，而例外的理由不是「值合不合规」**：那几个字符串下游会直接进
 * `hexToChannel`，认不出的写法当场 `throw`，而调它的 `applyThemeTokens` 由
 * `use-workspace-appearance.ts` 的 effect 无保护地调起——一格颜色写错炸掉的是整棵
 * 渲染树。这一道守的是**这一层不许炸**，与 `asComposition` 挡 `NaN` 是同一类，
 * 判据本身仍旧问的是 `hexToChannel`（`isChannelHex`），没有第二份实现。
 */
function asExtras(row: Record<string, unknown>): Partial<SkinManifest> {
  const tones = asTable(row.tones, 'string', (entry) => isChannelHex(entry as string));
  const fonts = row.fonts;
  const picked =
    typeof fonts === 'object' && fonts !== null
      ? {
          ...(typeof (fonts as Record<string, unknown>).sans === 'string'
            ? { sans: (fonts as Record<string, string>).sans }
            : {}),
          ...(typeof (fonts as Record<string, unknown>).mono === 'string'
            ? { mono: (fonts as Record<string, string>).mono }
            : {}),
        }
      : {};
  return {
    ...(Object.keys(picked).length === 0 ? {} : { fonts: picked }),
    ...(typeof row.typeScale === 'number' && Number.isFinite(row.typeScale)
      ? { typeScale: row.typeScale }
      : {}),
    ...(asTable(row.radius, 'number') === undefined
      ? {}
      : { radius: asTable(row.radius, 'number') as Readonly<Record<string, number>> }),
    ...(tones === undefined ? {} : { tones: tones as Readonly<Record<string, string>> }),
    ...(asComposition(row.heroComposition) === undefined
      ? {}
      : { heroComposition: asComposition(row.heroComposition) }),
  };
}

/**
 * 壁纸构图。**逐项挑，坏的一项当没给**，理由同上：一个填错的焦点让整套主题不显示，
 * 比让那一格落回正中坏得多。
 *
 * **这里只答「是不是那个类型」**，与上面那四组同一条：越界（`focusX: 9`）由宿主与插件
 * 那一层判（`heroCompositionProblem`），在这里再写一遍就是同一件事两份实现然后漂移。
 *
 * **`NaN` 是例外，必须挡在这里**：它过得了 `typeof`，却不是一个「越界的值」——
 * 挡它的理由**不是**「整条声明会作废」——实测 Chromium 与 WebKit，`calc(NaN * 100%)`
 * 的计算值是 `0%`，声明照常生效、另一个轴也还活着。理由是**焦点会无声地落到边上**，
 * 而作者填的是别的数。
 *
 * **叠加那三格同理，各按各的类型挑**。两个浓度与焦点走同一条数的判据（连 `NaN`
 * 那道一起）；遮罩颜色多一道 `isChannelHex`——它下游要进 `hexToChannel`，
 * 那一层只认六位、认不出**直接抛**，而 `applyThemeTokens` 的调用链上一个 `try/catch`
 * 都没有。这一道与色调那一格是同一类（守「这一层不许炸」），判据本身仍旧问的是
 * `hexToChannel` 自己那条正则，没有第二份实现。
 *
 * **越界仍旧不在这里判**（`maskOpacity: 1.4` 照收）：那是宿主与插件那一层的事，
 * 收下来之后由 `resolveOverlay` 逐格降级。
 */
function asComposition(value: unknown): SkinComposition | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  const number = (key: 'focusX' | 'focusY' | 'maskOpacity' | 'panelOpacity'): object => {
    const raw = row[key];
    return typeof raw === 'number' && Number.isFinite(raw) ? { [key]: raw } : {};
  };
  const picked: SkinComposition = {
    ...number('focusX'),
    ...number('focusY'),
    ...(row.safeArea === 'none' || row.safeArea === 'left' ? { safeArea: row.safeArea } : {}),
    ...(isColor(row.maskColor) ? { maskColor: row.maskColor } : {}),
    ...number('maskOpacity'),
    ...number('panelOpacity'),
  };
  return Object.keys(picked).length === 0 ? undefined : picked;
}

/** `accepts` 是类型之外再加的一道；不给就只按类型挑。 */
function asTable(
  value: unknown,
  kind: 'number' | 'string',
  accepts: (entry: unknown) => boolean = () => true,
): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === kind && accepts(entry)) {
      out[key] = entry;
    }
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

/**
 * 先发出去、稍后再等的那一次请求。**先挂一个空的 `catch`**：前一个 `await` 抛了的话，
 * 这一个就再没人等，它的失败会变成一条未处理的拒绝。挂上之后再 `await` 它，失败照样
 * 原样抛给等它的人。
 */
function settled<T>(pending: Promise<T>): Promise<T> {
  pending.catch(() => undefined);
  return pending;
}
