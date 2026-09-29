import { isDesktopPetScale } from '@/shared/lib/desktop-pet-scale.js';
import {
  desktopPetMotionProfileOf,
  type DesktopPetMotionProfile,
} from '@topos/plugin-desktop-pet/browser';

type Invoke = (command: string, args?: unknown) => Promise<unknown>;
type Unlisten = () => void;

interface NativeEvent {
  readonly payload: unknown;
}

type Listen = (event: string, handler: (event: NativeEvent) => void) => Promise<Unlisten>;

export type StandalonePetPhase = 'idle' | 'queued' | 'running' | 'needs-input' | 'error';

export interface StandalonePetAsset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly origin: 'builtin' | 'user';
  readonly spritesheet: string;
  /** 高清图集随快照一起带过去；独立窗口是启用中的桌宠，缺了它会退回常规图集。 */
  readonly hdSpritesheet?: string | undefined;
  /** 主题光效随快照一起带过去，独立窗口与输入框旁显示同一套光效。 */
  readonly aura?: { readonly halo: string; readonly particles: string } | undefined;
  readonly motion: DesktopPetMotionProfile;
  readonly columns: 8;
  readonly rows: 11;
  readonly cellWidth: 192;
  readonly cellHeight: 208;
}

export interface StandalonePetGlobals {
  readonly __TAURI__?: {
    readonly core?: { readonly invoke?: Invoke };
    readonly event?: { readonly listen?: Listen };
  };
  readonly __TAURI_INTERNALS__?: { readonly invoke?: Invoke };
}

interface SnapshotStorageReader {
  getItem(key: string): string | null;
}

interface SnapshotStorage extends SnapshotStorageReader {
  setItem(key: string, value: string): unknown;
}

export interface StandalonePetSnapshot {
  readonly visible: boolean;
  readonly selectedPetId: string;
  readonly petScale: number;
  readonly phase: StandalonePetPhase | undefined;
  readonly pet?: StandalonePetAsset | undefined;
}

export const STANDALONE_PET_CHANNEL = 'topos.desktop-pet';
export const STANDALONE_PET_STORAGE_KEY = 'topos.desktop-pet.snapshot';
export const STANDALONE_PET_VISIBILITY_REQUEST = 'desktop-pet-visibility-request';

const FALLBACK_SNAPSHOT: StandalonePetSnapshot = {
  visible: true,
  selectedPetId: 'mai-senpai',
  petScale: 1,
  phase: 'idle',
};

const PHASES = new Set(['idle', 'queued', 'running', 'needs-input', 'error']);

function invokeOf(globals: StandalonePetGlobals): Invoke | undefined {
  return globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
}

export function readStandalonePetSnapshot(storage: SnapshotStorageReader): StandalonePetSnapshot {
  try {
    const parsed = JSON.parse(storage.getItem(STANDALONE_PET_STORAGE_KEY) ?? 'null') as unknown;
    return standalonePetSnapshotOf(parsed) ?? FALLBACK_SNAPSHOT;
  } catch {
    return FALLBACK_SNAPSHOT;
  }
}

/** 本地恢复与 BroadcastChannel 共用的唯一输入边界。非法快照不进入独立窗口运行时。 */
export function standalonePetSnapshotOf(value: unknown): StandalonePetSnapshot | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  if (
    hasPetVersionField(row) ||
    typeof row.visible !== 'boolean' ||
    typeof row.selectedPetId !== 'string'
  ) {
    return undefined;
  }
  if (row.pet !== undefined && !isInstalledPet(row.pet)) {
    return undefined;
  }
  return {
    visible: row.visible,
    selectedPetId: row.selectedPetId,
    petScale: isDesktopPetScale(row.petScale) ? row.petScale : 1,
    phase:
      typeof row.phase === 'string' && PHASES.has(row.phase)
        ? (row.phase as StandalonePetPhase)
        : undefined,
    ...(row.pet === undefined ? {} : { pet: row.pet }),
  };
}

export function writeStandalonePetSnapshot(
  storage: SnapshotStorage,
  snapshot: StandalonePetSnapshot,
): void {
  // 用户宠物的动作条带是 data URL，整包可达数十 MB，不能写进 WebView 的 localStorage。
  // 独立窗口启动时先恢复轻量状态，完整资源随后由 BroadcastChannel 实时送达。
  const persistent = snapshot.pet?.origin === 'user' ? { ...snapshot, pet: undefined } : snapshot;
  storage.setItem(STANDALONE_PET_STORAGE_KEY, JSON.stringify(persistent));
}

export async function setStandalonePetVisible(
  globals: StandalonePetGlobals,
  visible: boolean,
): Promise<boolean> {
  return invokeCommand(globals, 'set_desktop_pet_visible', { visible });
}

export async function resizeStandalonePet(
  globals: StandalonePetGlobals,
  scale: number,
): Promise<boolean> {
  return invokeCommand(globals, 'set_desktop_pet_scale', { scale });
}

export async function showMainWindow(globals: StandalonePetGlobals): Promise<boolean> {
  return invokeCommand(globals, 'show_main_window');
}

export async function listenStandalonePetVisibilityRequests(
  globals: StandalonePetGlobals,
  onVisibilityChange: (visible: boolean) => void,
): Promise<Unlisten> {
  const listen = globals.__TAURI__?.event?.listen;
  if (listen === undefined) {
    return () => undefined;
  }
  return listen(STANDALONE_PET_VISIBILITY_REQUEST, (event) => {
    if (typeof event.payload === 'boolean') {
      onVisibilityChange(event.payload);
    }
  });
}

export async function connectStandalonePetVisibility(
  globals: StandalonePetGlobals,
  onVisibilityChange: (visible: boolean) => void,
): Promise<Unlisten> {
  let querying = true;
  const pending: boolean[] = [];
  const receive = (visible: boolean) => {
    if (querying) {
      pending.push(visible);
      return;
    }
    onVisibilityChange(visible);
  };
  const flushPending = () => {
    querying = false;
    pending.forEach((visible) => onVisibilityChange(visible));
  };
  const unlisten = await listenStandalonePetVisibilityRequests(globals, receive);
  try {
    const invoke = invokeOf(globals);
    if (invoke === undefined) {
      flushPending();
      return unlisten;
    }
    const value = await invoke('desktop_pet_visibility_state');
    if (typeof value !== 'object' || value === null) {
      flushPending();
      return unlisten;
    }
    const state = value as { readonly initialized?: unknown; readonly visible?: unknown };
    if (pending.length === 0 && state.initialized === true && typeof state.visible === 'boolean') {
      onVisibilityChange(state.visible);
    }
    flushPending();
    return unlisten;
  } catch (error) {
    flushPending();
    unlisten();
    throw error;
  }
}

interface ScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function screenRectOf(value: unknown): ScreenRect | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const rect = value as Record<string, unknown>;
  const numbers = [rect.x, rect.y, rect.width, rect.height];
  return numbers.every((one) => typeof one === 'number' && Number.isFinite(one))
    ? (rect as unknown as ScreenRect)
    : null;
}

/**
 * 独立桌宠窗口的原生移动口：拖拽时逐帧移动整个窗口，并读取全局光标位置；
 * 几何取窗口所在显示器的工作区。取不到时返回 `null`，舞台原地不动。
 */
export function standalonePetWindowPort(globals: StandalonePetGlobals) {
  return {
    async geometry(): Promise<{ window: ScreenRect; workArea: ScreenRect } | null> {
      try {
        const value = (await invokeOf(globals)?.('desktop_pet_geometry')) as
          { readonly window?: unknown; readonly workArea?: unknown } | undefined;
        const window = screenRectOf(value?.window);
        const workArea = screenRectOf(value?.workArea);
        return window === null || workArea === null ? null : { window, workArea };
      } catch {
        return null;
      }
    },
    moveTo(x: number, y: number): Promise<boolean> {
      return invokeCommand(globals, 'set_desktop_pet_position', { x, y });
    },
    async cursor(): Promise<{ x: number; y: number } | null> {
      try {
        const value = (await invokeOf(globals)?.('desktop_pet_cursor')) as
          { readonly x?: unknown; readonly y?: unknown } | undefined;
        return typeof value?.x === 'number' && typeof value.y === 'number'
          ? { x: value.x, y: value.y }
          : null;
      } catch {
        return null;
      }
    },
  };
}

/** 上报身体区（窗口内逻辑坐标）：原生侧据此让其余透明区域点击穿透。 */
export function setStandalonePetHitRegion(
  globals: StandalonePetGlobals,
  rect: ScreenRect,
): Promise<boolean> {
  return invokeCommand(globals, 'set_desktop_pet_hit_region', { ...rect });
}

/** 拖拽中或快捷栏打开时整窗保持可交互，否则按身体区判定（参考 dsh-pet 的 inputBusy）。 */
export function setStandalonePetInputBusy(
  globals: StandalonePetGlobals,
  busy: boolean,
): Promise<boolean> {
  return invokeCommand(globals, 'set_desktop_pet_input_busy', { busy });
}

async function invokeCommand(
  globals: StandalonePetGlobals,
  command: string,
  args?: unknown,
): Promise<boolean> {
  try {
    const invoke = invokeOf(globals);
    if (invoke === undefined) {
      return false;
    }
    if (args === undefined) {
      await invoke(command);
    } else {
      await invoke(command, args);
    }
    return true;
  } catch {
    return false;
  }
}

function isAura(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const aura = value as Record<string, unknown>;
  return typeof aura.halo === 'string' && typeof aura.particles === 'string';
}

function hasPetVersionField(value: unknown, seen: Set<object> = new Set()): boolean {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return false;
  }
  seen.add(value);
  if (
    !Array.isArray(value) &&
    (Object.hasOwn(value, 'version') ||
      Object.hasOwn(value, 'schemaVersion') ||
      Object.hasOwn(value, 'spriteVersionNumber'))
  ) {
    return true;
  }
  return Object.values(value).some((one) => hasPetVersionField(one, seen));
}

function hasValidPetAnimationFields(row: Record<string, unknown>): boolean {
  if (typeof row.motion !== 'object' || row.motion === null) {
    return false;
  }
  return desktopPetMotionProfileOf(row.motion) !== undefined;
}

function isInstalledPet(value: unknown): value is StandalonePetAsset {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const row = value as Record<string, unknown>;
  if (hasPetVersionField(row)) {
    return false;
  }
  return (
    typeof row.id === 'string' &&
    typeof row.name === 'string' &&
    typeof row.description === 'string' &&
    (row.origin === 'builtin' || row.origin === 'user') &&
    typeof row.spritesheet === 'string' &&
    (row.hdSpritesheet === undefined || typeof row.hdSpritesheet === 'string') &&
    (row.aura === undefined || isAura(row.aura)) &&
    hasValidPetAnimationFields(row) &&
    row.columns === 8 &&
    row.rows === 11 &&
    row.cellWidth === 192 &&
    row.cellHeight === 208
  );
}
