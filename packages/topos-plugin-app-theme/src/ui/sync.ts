import type {
  UiAppearanceSnapshot,
  UiServices,
  UiControlProxy,
  UiAppearance,
} from '@topos/ui-extension';
import { asSkins } from './appearance-parse.js';

const owner = '@topos/plugin-app-theme';
/** 连接更换不等于用户放弃尚未保存的修改；按外观端口实例保存待重试状态。 */
const pendingWrites = new WeakMap<
  UiAppearance,
  { snapshot: UiAppearanceSnapshot; before: UiAppearanceSnapshot }
>();
function keyOf(snapshot: UiAppearanceSnapshot): string {
  return JSON.stringify([
    snapshot.scheme,
    snapshot.font,
    snapshot.typeSize,
    snapshot.theme,
    snapshot.themes.map(({ id }) => id),
  ]);
}
function settingsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** 插件负责持久化和失效重读；宿主外观端口只应用视觉状态。 */
export async function connectAppearance(services: UiServices): Promise<() => void> {
  const appearance = services.appearance;
  const control = services.control;
  if (appearance === undefined || control === undefined) {
    return () => undefined;
  }
  let closed = false;
  let ready = false;
  let revision = 0;
  let previous = appearance.snapshot();
  let lastKey = keyOf(previous);
  let writes = Promise.resolve();
  const report = (error: unknown): void =>
    services.feedback?.error(
      `外观同步失败：${error instanceof Error ? error.message : String(error)}`,
    );
  const push = async (
    snapshot: UiAppearanceSnapshot,
    before: UiAppearanceSnapshot,
  ): Promise<void> => {
    if (closed) {
      return;
    }
    await saveAppearance(control, snapshot, before);
    if (pendingWrites.get(appearance)?.snapshot === snapshot) {
      pendingWrites.delete(appearance);
    }
  };
  const off = appearance.subscribe(() => {
    if (closed || !ready) {
      return;
    }
    const snapshot = appearance.snapshot();
    const key = keyOf(snapshot);
    if (key === lastKey) {
      return;
    }
    const before = previous;
    previous = snapshot;
    lastKey = key;
    pendingWrites.set(appearance, { snapshot, before });
    writes = writes.then(() => push(snapshot, before)).catch(report);
  });
  const pull = async (initial: boolean): Promise<void> => {
    revision += 1;
    const ownRevision = revision;
    const before = appearance.snapshot();
    const [rawSettings, rawThemes] = await Promise.all([
      control.call(`${owner}.appearance-read`),
      control.call(`${owner}.skin-list`),
    ]);
    if (closed || ownRevision !== revision) {
      return;
    }
    if (!Array.isArray(rawThemes)) {
      throw new Error('主题目录返回了无法识别的数据。请重新连接后台服务后重试。');
    }
    const settings = settingsOf(rawSettings);
    const themes = asSkins(rawThemes);
    const current = appearance.snapshot();
    const pending = pendingWrites.get(appearance);
    if (initial && (pending !== undefined || keyOf(current) !== keyOf(before))) {
      ready = true;
      previous = current;
      lastKey = keyOf(current);
      const base = pending?.before ?? before;
      pendingWrites.set(appearance, { snapshot: current, before: base });
      writes = writes.then(() => push(current, base)).catch(report);
      return;
    }
    const target = targetOf(current, themes, settings);
    previous = target;
    lastKey = keyOf(target);
    ready = true;
    appearance.apply({
      themes,
      theme: target.theme,
      scheme: target.scheme,
      font: target.font,
      typeSize: target.typeSize,
    });
  };
  const stopConfiguration = services.configuration?.subscribe('desktop', () => {
    void writes.then(() => pull(false)).catch(report);
  });
  try {
    await pull(true);
  } catch (error) {
    report(error);
    ready = true;
  }
  return () => {
    closed = true;
    revision += 1;
    stopConfiguration?.();
    off();
  };
}

function targetOf(
  current: UiAppearanceSnapshot,
  themes: UiAppearanceSnapshot['themes'],
  settings: Record<string, unknown>,
): UiAppearanceSnapshot {
  const selected =
    [...themes, ...current.nativeThemes].find((theme) => theme.id === settings.skinId) ??
    current.theme;
  return {
    ...current,
    themes,
    theme: selected,
    scheme:
      settings.scheme === 'dark' || settings.scheme === 'light' ? settings.scheme : current.scheme,
    font: typeof settings.font === 'string' ? settings.font : current.font,
    typeSize: typeof settings.typeSize === 'number' ? settings.typeSize : current.typeSize,
  };
}

async function saveAppearance(
  control: UiControlProxy,
  snapshot: UiAppearanceSnapshot,
  before: UiAppearanceSnapshot,
): Promise<void> {
  const remaining = new Set(snapshot.themes.map(({ id }) => id));
  for (const theme of before.themes) {
    if (theme.origin === 'user' && !remaining.has(theme.id)) {
      await control.call(`${owner}.skin-remove`, { id: theme.id });
    }
  }
  if (snapshot.theme.origin === 'user') {
    await control.call(`${owner}.skin-save`, { ...snapshot.theme });
  }
  await control.call(`${owner}.appearance-write`, {
    scheme: snapshot.scheme,
    font: snapshot.font,
    typeSize: snapshot.typeSize,
    skinId: snapshot.theme.id,
  });
}
