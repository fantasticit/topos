import { isDesktopPetScale } from '@/shared/lib/desktop-pet-scale.js';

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
  readonly smoothRows?: readonly string[] | undefined;
  readonly smoothFrameInterpolation?: true | undefined;
  readonly smoothBlockedBlendFrames?: readonly (readonly number[])[] | undefined;
  readonly smoothTextureColumns?: number | undefined;
  readonly spriteVersionNumber: 2;
  readonly columns: 8;
  readonly rows: 11;
  readonly cellWidth: 192;
  readonly cellHeight: 208;
}

interface NativeWindow {
  startDragging?: () => Promise<void>;
}

export interface StandalonePetGlobals {
  readonly __TAURI__?: {
    readonly core?: { readonly invoke?: Invoke };
    readonly event?: { readonly listen?: Listen };
    readonly window?: { readonly getCurrentWindow?: () => NativeWindow };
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
export const STANDALONE_PET_STORAGE_KEY = 'topos.desktop-pet.snapshot.v1';
export const STANDALONE_PET_VISIBILITY_REQUEST = 'desktop-pet-visibility-request';

const FALLBACK_SNAPSHOT: StandalonePetSnapshot = {
  visible: true,
  selectedPetId: 'xiaoda-v1',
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
    if (typeof parsed !== 'object' || parsed === null) {
      return FALLBACK_SNAPSHOT;
    }
    const row = parsed as Record<string, unknown>;
    if (typeof row.visible !== 'boolean' || typeof row.selectedPetId !== 'string') {
      return FALLBACK_SNAPSHOT;
    }
    return {
      visible: row.visible,
      selectedPetId: row.selectedPetId,
      petScale: isDesktopPetScale(row.petScale) ? row.petScale : 1,
      phase:
        typeof row.phase === 'string' && PHASES.has(row.phase)
          ? (row.phase as StandalonePetPhase)
          : undefined,
      ...(isInstalledPet(row.pet) ? { pet: row.pet } : {}),
    };
  } catch {
    return FALLBACK_SNAPSHOT;
  }
}

export function writeStandalonePetSnapshot(
  storage: SnapshotStorage,
  snapshot: StandalonePetSnapshot,
): void {
  storage.setItem(STANDALONE_PET_STORAGE_KEY, JSON.stringify(snapshot));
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

export async function startStandalonePetDrag(globals: StandalonePetGlobals): Promise<boolean> {
  try {
    const current = globals.__TAURI__?.window?.getCurrentWindow?.();
    if (current?.startDragging !== undefined) {
      await current.startDragging();
      return true;
    }
    const invoke = invokeOf(globals);
    if (invoke === undefined) {
      return false;
    }
    await invoke('plugin:window|start_dragging', { label: 'desktop-pet' });
    return true;
  } catch {
    return false;
  }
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

function isSmoothFrameInterpolation(value: unknown): boolean {
  return value === undefined || value === true;
}

function isSmoothBlockedBlendFrames(value: unknown): boolean {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.every(
        (row) => Array.isArray(row) && row.every((frame) => Number.isInteger(frame) && frame >= 0),
      ))
  );
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isOptionalStringArray(value: unknown): boolean {
  return (
    value === undefined || (Array.isArray(value) && value.every((item) => typeof item === 'string'))
  );
}

function hasValidPetAnimationFields(row: Record<string, unknown>): boolean {
  return (
    isOptionalStringArray(row.smoothRows) &&
    isSmoothFrameInterpolation(row.smoothFrameInterpolation) &&
    isSmoothBlockedBlendFrames(row.smoothBlockedBlendFrames) &&
    (row.smoothTextureColumns === undefined || isPositiveInteger(row.smoothTextureColumns))
  );
}

function isInstalledPet(value: unknown): value is StandalonePetAsset {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === 'string' &&
    typeof row.name === 'string' &&
    typeof row.description === 'string' &&
    (row.origin === 'builtin' || row.origin === 'user') &&
    typeof row.spritesheet === 'string' &&
    (row.hdSpritesheet === undefined || typeof row.hdSpritesheet === 'string') &&
    (row.aura === undefined || isAura(row.aura)) &&
    hasValidPetAnimationFields(row) &&
    row.spriteVersionNumber === 2 &&
    row.columns === 8 &&
    row.rows === 11 &&
    row.cellWidth === 192 &&
    row.cellHeight === 208
  );
}
