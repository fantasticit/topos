import {
  DEFAULT_DESKTOP_PET_SNAPSHOT,
  desktopPetSnapshotOf,
  type AnimatedDesktopPet,
  type DesktopPetSnapshot,
} from '@topos/plugin-desktop-pet/browser';

type Invoke = (command: string, args?: unknown) => Promise<unknown>;
type Unlisten = () => void;

interface NativeEvent {
  readonly payload: unknown;
}

type Listen = (event: string, handler: (event: NativeEvent) => void) => Promise<Unlisten>;

export type StandalonePetAsset = AnimatedDesktopPet;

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

export type StandalonePetSnapshot = DesktopPetSnapshot;

export const STANDALONE_PET_CHANNEL = 'topos.desktop-pet';
export const STANDALONE_PET_STORAGE_KEY = 'topos.desktop-pet.snapshot';
export const STANDALONE_PET_VISIBILITY_REQUEST = 'desktop-pet-visibility-request';

function invokeOf(globals: StandalonePetGlobals): Invoke | undefined {
  return globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
}

export function readStandalonePetSnapshot(storage: SnapshotStorageReader): StandalonePetSnapshot {
  try {
    const parsed = JSON.parse(storage.getItem(STANDALONE_PET_STORAGE_KEY) ?? 'null') as unknown;
    return desktopPetSnapshotOf(parsed) ?? DEFAULT_DESKTOP_PET_SNAPSHOT;
  } catch {
    return DEFAULT_DESKTOP_PET_SNAPSHOT;
  }
}

export const standalonePetSnapshotOf = desktopPetSnapshotOf;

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
