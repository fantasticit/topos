import { DESKTOP_PET_CELL_WIDTH } from './scale.js';

export const DESKTOP_PET_ACTION_IDS = [
  'idle',
  'run-right',
  'run-left',
  'wave',
  'jump',
  'failed',
  'waiting',
  'working',
  'review',
] as const;

export interface DesktopPetMotionAction {
  readonly id: (typeof DESKTOP_PET_ACTION_IDS)[number];
  readonly row: number;
  readonly strip: string;
  readonly keyFrameCount: number;
  readonly textureFrameCount: number;
  readonly textureColumns?: number | undefined;
  readonly loopFrameCount: number;
  readonly onceFrameCount: number;
  readonly fps: number;
  readonly interpolate: boolean;
  readonly blockedBlendFrames: readonly number[];
}

export interface DesktopPetMotionProfile {
  readonly renderer: 'topos-webgl';
  readonly cellWidth: typeof DESKTOP_PET_CELL_WIDTH;
  readonly cellHeight: 208;
  readonly pixelRatio: number;
  readonly actions: readonly DesktopPetMotionAction[];
}

function positiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) > 0;
}

function actionShapeValid(action: Record<string, unknown>, row: number): boolean {
  return (
    action.id === DESKTOP_PET_ACTION_IDS[row] &&
    action.row === row &&
    typeof action.strip === 'string' &&
    typeof action.fps === 'number' &&
    typeof action.interpolate === 'boolean'
  );
}

function actionCountsValid(action: Record<string, unknown>, textureFrameCount: number): boolean {
  if (
    !positiveInteger(action.keyFrameCount) ||
    !positiveInteger(action.textureFrameCount) ||
    !positiveInteger(action.loopFrameCount) ||
    !positiveInteger(action.onceFrameCount)
  ) {
    return false;
  }
  const textureColumns = action.textureColumns ?? textureFrameCount;
  return (
    Number(action.keyFrameCount) <= textureFrameCount &&
    Number(action.loopFrameCount) <= textureFrameCount &&
    Number(action.onceFrameCount) <= textureFrameCount &&
    positiveInteger(textureColumns) &&
    Number(textureColumns) <= textureFrameCount
  );
}

function actionTimingValid(action: Record<string, unknown>, textureFrameCount: number): boolean {
  return (
    Number(action.fps) >= 24 && Number(action.fps) <= 30 && textureFrameCount >= Number(action.fps)
  );
}

function blockedFramesValid(value: unknown, textureFrameCount: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.every(
      (frame) =>
        Number.isInteger(frame) && Number(frame) >= 0 && Number(frame) < textureFrameCount - 1,
    )
  );
}

function hasVersionField(value: unknown, seen: Set<object> = new Set()): boolean {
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
  return Object.values(value).some((one) => hasVersionField(one, seen));
}

function actionOf(value: unknown, row: number): DesktopPetMotionAction | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const action = value as Record<string, unknown>;
  if (hasVersionField(action)) {
    return undefined;
  }
  const textureFrameCount = Number(action.textureFrameCount);
  const blocked = action.blockedBlendFrames;
  if (
    !actionShapeValid(action, row) ||
    !actionCountsValid(action, textureFrameCount) ||
    !actionTimingValid(action, textureFrameCount) ||
    !blockedFramesValid(blocked, textureFrameCount)
  ) {
    return undefined;
  }
  return {
    id: DESKTOP_PET_ACTION_IDS[row] ?? 'idle',
    row,
    strip: action.strip as string,
    keyFrameCount: Number(action.keyFrameCount),
    textureFrameCount,
    ...(action.textureColumns === undefined
      ? {}
      : { textureColumns: Number(action.textureColumns) }),
    loopFrameCount: Number(action.loopFrameCount),
    onceFrameCount: Number(action.onceFrameCount),
    fps: Number(action.fps),
    interpolate: action.interpolate as boolean,
    blockedBlendFrames: blocked,
  };
}

export function desktopPetMotionProfileOf(value: unknown): DesktopPetMotionProfile | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const profile = value as Record<string, unknown>;
  if (
    hasVersionField(profile) ||
    profile.renderer !== 'topos-webgl' ||
    profile.cellWidth !== DESKTOP_PET_CELL_WIDTH ||
    profile.cellHeight !== 208 ||
    !positiveInteger(profile.pixelRatio) ||
    Number(profile.pixelRatio) > 4 ||
    !Array.isArray(profile.actions) ||
    profile.actions.length !== DESKTOP_PET_ACTION_IDS.length
  ) {
    return undefined;
  }
  const actions = profile.actions.map(actionOf);
  if (actions.some((action) => action === undefined)) {
    return undefined;
  }
  return {
    renderer: 'topos-webgl',
    cellWidth: DESKTOP_PET_CELL_WIDTH,
    cellHeight: 208,
    pixelRatio: Number(profile.pixelRatio),
    actions: actions as DesktopPetMotionAction[],
  };
}
