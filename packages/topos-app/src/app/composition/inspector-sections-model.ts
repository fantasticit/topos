/*
 * 会话检视列的分区编排（design §23.7，S-APP-06）。
 *
 * App 只认 slot、order、visibleWhen 与平台态；分区里画什么全部归插件。App 自带的分区
 * （尚未迁移的那几块）占 100 / 200 / 300，与插件分区同一条排序轴，迁移后位置不变。
 *
 * 本文件零导入：验收包要跨包复用它，而那边的 `@/` 指向宿主源码。
 */
/** 编排只需要的分区字段；结构上与目录解析出的 `PluginInspectorSurface` 一致。 */
export interface InspectorSectionSurface {
  readonly pluginId: string;
  readonly pluginState: string;
  readonly id: string;
  readonly title: string;
  readonly order: number;
  readonly visibleWhen: 'always' | 'when-active';
}

/**
 * 平台态的唯一判据：`loading` 未答复、`ready` 已上报过摘要、`failed` 会话未能打开或在统一
 * 加载时限内没有上报。
 */
export type InspectorSectionPhase = 'loading' | 'ready' | 'failed';

export interface InspectorSectionStatus {
  readonly phase: InspectorSectionPhase;
  /** `failed` 的原因：打开时出错（`open`），或时限内没有上报（`timeout`）。 */
  readonly failure?: 'open' | 'address' | 'resource' | 'timeout' | undefined;
  /** 界面自报有无内容；未上报前为 undefined。 */
  readonly active?: boolean | undefined;
  /** 界面上报的计数；未上报前不显示数字（不显示 0）。 */
  readonly count?: number | undefined;
  /** 主体高度；重新加载时保留上次高度作占位。 */
  readonly height?: number | undefined;
  /** 界面自报：可见时它替本插件及其依赖插件说话（design §23.22）。 */
  readonly absorbsActivity?: boolean | undefined;
}

export interface InspectorNativeModule {
  readonly key: string;
  readonly order: number;
}

export type InspectorEntry<S extends InspectorSectionSurface = InspectorSectionSurface> =
  | { readonly kind: 'native'; readonly key: string }
  | {
      readonly kind: 'section';
      readonly key: string;
      readonly surface: S;
      /** false 时仍挂载（好让界面上报有无内容），但不占版面、不进读屏与 Tab 顺序。 */
      readonly visible: boolean;
    };

export interface InspectorLayout<S extends InspectorSectionSurface = InspectorSectionSurface> {
  readonly entries: readonly InspectorEntry<S>[];
  /** 仍有分区未答复且此刻无一可见：整页签只显示一组占位，不得提前说「没有内容」。 */
  readonly pending: boolean;
  /** 全部已答复且无一可见：沿用现状的全局空态文案。 */
  readonly empty: boolean;
  /** 本次打开期间曾经可用、现已停用的分区标题（停用脚注）。 */
  readonly disabledTitles: readonly string[];
}

export const LOADING_STATUS: InspectorSectionStatus = Object.freeze({ phase: 'loading' });

/** surface 的不透明键：同序时按它的字典序排；App 不解释其中的插件 id。 */
export function inspectorSectionKey(surface: Pick<InspectorSectionSurface, 'pluginId' | 'id'>) {
  return JSON.stringify([surface.pluginId, surface.id]);
}

export function inspectorSectionLive(surface: InspectorSectionSurface): boolean {
  return surface.pluginState === 'active' || surface.pluginState === 'degraded';
}

function sectionVisible(surface: InspectorSectionSurface, status: InspectorSectionStatus): boolean {
  return status.phase === 'failed' || surface.visibleWhen === 'always' || status.active === true;
}

function sectionAnswered(status: InspectorSectionStatus): boolean {
  return status.phase === 'failed' || status.active !== undefined;
}

function compareEntries(
  left: { readonly order: number; readonly key: string },
  right: { readonly order: number; readonly key: string },
): number {
  if (left.order !== right.order) {
    return left.order - right.order;
  }
  if (left.key === right.key) {
    return 0;
  }
  return left.key < right.key ? -1 : 1;
}

export function inspectorLayoutOf<S extends InspectorSectionSurface>(input: {
  readonly surfaces: readonly S[];
  readonly statuses: ReadonlyMap<string, InspectorSectionStatus>;
  readonly natives: readonly InspectorNativeModule[];
  /** 本次打开期间见过处于可用状态的分区：键 → 标题。 */
  readonly seen: ReadonlyMap<string, string>;
}): InspectorLayout<S> {
  const live = input.surfaces.filter(inspectorSectionLive);
  const ranked = [
    ...input.natives.map((native) => ({
      order: native.order,
      key: native.key,
      entry: { kind: 'native', key: native.key } as InspectorEntry<S>,
    })),
    ...live.map((surface) => {
      const key = inspectorSectionKey(surface);
      const status = input.statuses.get(key) ?? LOADING_STATUS;
      return {
        order: surface.order,
        key,
        entry: { kind: 'section', key, surface, visible: sectionVisible(surface, status) },
      } as { order: number; key: string; entry: InspectorEntry<S> };
    }),
  ].sort(compareEntries);
  const entries = ranked.map((item) => item.entry);
  const anyVisible = entries.some((entry) => entry.kind === 'native' || entry.visible);
  const unanswered = live.some(
    (surface) =>
      !sectionAnswered(input.statuses.get(inspectorSectionKey(surface)) ?? LOADING_STATUS),
  );
  const liveKeys = new Set(live.map(inspectorSectionKey));
  const disabledTitles = [...input.seen]
    .filter(([key]) => !liveKeys.has(key))
    .map(([, title]) => title);
  return {
    entries,
    pending: !anyVisible && unanswered,
    empty: !anyVisible && !unanswered,
    disabledTitles,
  };
}

/**
 * 此刻**替活动行说话**的分区所属插件（design §23.22）：已就绪、自报 `absorbsActivity` 且可见的那些。
 * App 自带的「任务」分区让出这些插件及其依赖插件的行；加载中、失败、不可见或插件停用的分区不算——
 * 让位只发生在那个分区真的把内容摆出来的时候。
 */
export function absorbingOwnersOf<S extends InspectorSectionSurface>(input: {
  readonly surfaces: readonly S[];
  readonly statuses: ReadonlyMap<string, InspectorSectionStatus>;
}): ReadonlySet<string> {
  return new Set(
    input.surfaces
      .filter(inspectorSectionLive)
      .filter((surface) => {
        const status = input.statuses.get(inspectorSectionKey(surface)) ?? LOADING_STATUS;
        return (
          status.phase === 'ready' &&
          status.absorbsActivity === true &&
          sectionVisible(surface, status)
        );
      })
      .map((surface) => surface.pluginId),
  );
}

/** 停用脚注：一行说明去向，多个分区合并成一句。 */
export function disabledFootnoteOf(titles: readonly string[]): string | null {
  if (titles.length === 0) {
    return null;
  }
  const names = titles.map((title) => `「${title}」`).join('');
  return titles.length === 1
    ? `${names}所属插件已停用，此分区暂不显示。`
    : `${names}所属插件已停用，相关分区暂不显示。`;
}
