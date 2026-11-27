import type { ToposHost } from '../host.js';
import {
  readLocalDocument,
  updateLocalDocument,
  objectOf,
  onlyKeys,
  revisionOf,
  requireRevision,
} from '../local-document.js';
import { nativeError } from './window-registry.js';
import { assertRestartAllowed } from '../restart-readiness.js';

interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Display extends Rectangle {
  displayRef: string | null;
  scale: number;
}
export interface WindowPlacement extends Display {
  maximized?: boolean;
  screen: Display;
}
interface PlacementDocument {
  revision: number;
  placements: Record<string, WindowPlacement>;
}
const file = 'desktop-window-placements.json';
const initial = (): PlacementDocument => ({ revision: 0, placements: {} });
function scopeOf(value: string) {
  if (
    !/^[a-zA-Z0-9._:-]{1,128}$/.test(value) ||
    ['__proto__', 'constructor', 'prototype'].includes(value)
  ) {
    return nativeError('INVALID_PARAMS', '内容位置无效，请重新打开工作面。');
  }
  return value;
}
function rectangleOf(raw: unknown): Rectangle {
  const value = objectOf(raw);
  for (const key of ['x', 'y', 'width', 'height']) {
    if (
      typeof value[key] !== 'number' ||
      !Number.isFinite(value[key]) ||
      Math.abs(value[key]) > 100_000
    ) {
      return nativeError('INVALID_PARAMS', '窗口位置无效，请重新调整窗口。');
    }
  }
  if (Number(value.width) <= 0 || Number(value.height) <= 0) {
    return nativeError('INVALID_PARAMS', '窗口尺寸无效，请重新调整窗口。');
  }
  return {
    x: Number(value.x),
    y: Number(value.y),
    width: Number(value.width),
    height: Number(value.height),
  };
}
function displayOf(raw: unknown): Display {
  const value = objectOf(raw);
  onlyKeys(value, ['x', 'y', 'width', 'height', 'displayRef', 'scale']);
  if (
    (value.displayRef !== null &&
      (typeof value.displayRef !== 'string' || value.displayRef.length > 256)) ||
    typeof value.scale !== 'number' ||
    !Number.isFinite(value.scale) ||
    value.scale < 0.25 ||
    value.scale > 8
  ) {
    return nativeError('INVALID_PARAMS', '显示器信息无效，请重新打开工作面。');
  }
  return {
    ...rectangleOf(value),
    displayRef: value.displayRef as string | null,
    scale: value.scale,
  };
}
export function windowPlacementOf(raw: unknown): WindowPlacement {
  const value = objectOf(raw);
  onlyKeys(value, ['x', 'y', 'width', 'height', 'displayRef', 'scale', 'screen', 'maximized']);
  if (value.maximized !== undefined && typeof value.maximized !== 'boolean') {
    return nativeError('INVALID_PARAMS', '窗口状态无效，请重新打开工作面。');
  }
  const { screen, maximized, ...bounds } = value;
  return {
    ...displayOf(bounds),
    screen: displayOf(screen),
    ...(maximized === undefined ? {} : { maximized }),
  };
}
function decode(raw: unknown): PlacementDocument {
  const value = objectOf(raw);
  onlyKeys(value, ['revision', 'placements']);
  const placements = objectOf(value.placements);
  if (Object.keys(placements).length > 64) {
    return nativeError('PLACEMENT_LIMIT', '保存的窗口位置过多，请重置布局后重试。');
  }
  return {
    revision: revisionOf(value.revision),
    placements: Object.fromEntries(
      Object.entries(placements).map(([key, entry]) => [scopeOf(key), windowPlacementOf(entry)]),
    ),
  };
}
export async function readWindowPlacement(host: ToposHost, surfaceRef: string) {
  const value = await readLocalDocument(host, file, decode, initial);
  const key = scopeOf(surfaceRef);
  return {
    revision: value.revision,
    placement: Object.hasOwn(value.placements, key) ? value.placements[key]! : null,
  };
}
export async function saveWindowPlacement(
  host: ToposHost,
  surfaceRef: string,
  expectedRevision: number,
  raw: unknown,
) {
  assertRestartAllowed(host);
  const key = scopeOf(surfaceRef);
  const placement = windowPlacementOf(raw);
  const saved = await updateLocalDocument(host, file, decode, initial, (current) => {
    assertRestartAllowed(host);
    requireRevision(current.revision, expectedRevision);
    return decode({
      revision: current.revision + 1,
      placements: { ...current.placements, [key]: placement },
    });
  });
  return { revision: saved.revision, placement: saved.placements[key] };
}
function intersection(a: Rectangle, b: Rectangle) {
  return (
    Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  );
}
/** 使用当前屏幕重新计算物理几何；显示器缺席时不猜测可见区域。 */
export function restorePlacement(
  saved: WindowPlacement,
  screens: readonly Display[],
): Rectangle | null {
  if (screens.length === 0) {
    return null;
  }
  const matching = screens.filter(
    (screen) => saved.displayRef !== null && screen.displayRef === saved.displayRef,
  );
  const candidates = matching.length > 0 ? matching : screens;
  const target = candidates.reduce((best, screen) =>
    intersection(saved, screen) > intersection(saved, best) ? screen : best,
  );
  const ratio = target.scale / saved.scale;
  const width = Math.min(
    target.width,
    Math.max(Math.min(430 * target.scale, target.width), Math.round(saved.width * ratio)),
  );
  const height = Math.min(
    target.height,
    Math.max(Math.min(300 * target.scale, target.height), Math.round(saved.height * ratio)),
  );
  return {
    x: Math.round(
      Math.max(
        target.x,
        Math.min(target.x + target.width - width, target.x + (saved.x - saved.screen.x) * ratio),
      ),
    ),
    y: Math.round(
      Math.max(
        target.y,
        Math.min(target.y + target.height - height, target.y + (saved.y - saved.screen.y) * ratio),
      ),
    ),
    width,
    height,
  };
}
export async function restoreWindowPlacement(host: ToposHost, surfaceRef: string, raw: unknown) {
  if (!Array.isArray(raw) || raw.length > 64) {
    return nativeError('INVALID_PARAMS', '显示器信息无法确认，请重试。');
  }
  const screens = raw.map(displayOf);
  const saved = await readWindowPlacement(host, surfaceRef);
  return {
    revision: saved.revision,
    maximized: saved.placement?.maximized === true,
    placement: saved.placement === null ? null : restorePlacement(saved.placement, screens),
  };
}
