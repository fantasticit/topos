export interface DesktopPetMotionAction {
  readonly id: string;
  readonly row: number;
  readonly strip: string;
  readonly keyFrameCount: number;
  readonly textureFrameCount: number;
  /** 二维动作纹理每行的帧数；缺省时保持单行条带。 */
  readonly textureColumns?: number | undefined;
  readonly loopFrameCount: number;
  readonly onceFrameCount: number;
  readonly fps: number;
  readonly interpolate: boolean;
  readonly blockedBlendFrames: readonly number[];
}

export interface DesktopPetMotionProfile {
  readonly schemaVersion: 1;
  readonly renderer: 'topos-webgl-v1';
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly pixelRatio: number;
  readonly actions: readonly DesktopPetMotionAction[];
}

export interface DesktopPetVideoAction {
  readonly id: (typeof ACTION_IDS)[number];
  readonly row: number;
  readonly src: string;
  readonly poster: string;
}

/** 新引擎动作媒体；视频承担帧时钟，poster 只用于无媒体与减少动态效果降级。 */
export interface DesktopPetVideoProfile {
  readonly schemaVersion: 1;
  readonly renderer: 'topos-video-v1';
  readonly actions: readonly DesktopPetVideoAction[];
}

const ACTION_IDS = [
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

function positiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) > 0;
}

function validBlockedBlendFrames(value: unknown, textureFrameCount: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every(
      (frame) =>
        Number.isInteger(frame) &&
        Number(frame) >= 0 &&
        Number(frame) < Number(textureFrameCount) - 1,
    )
  );
}

function validTextureColumns(
  value: unknown,
  textureFrameCount: unknown,
): value is number | undefined {
  return (
    value === undefined || (positiveInteger(value) && Number(value) <= Number(textureFrameCount))
  );
}

function validFrameCounts(action: Record<string, unknown>): boolean {
  const textureFrameCount = action.textureFrameCount;
  return (
    positiveInteger(action.keyFrameCount) &&
    positiveInteger(textureFrameCount) &&
    positiveInteger(action.loopFrameCount) &&
    positiveInteger(action.onceFrameCount) &&
    Number(action.keyFrameCount) <= Number(textureFrameCount) &&
    Number(action.loopFrameCount) <= Number(textureFrameCount) &&
    Number(action.onceFrameCount) <= Number(textureFrameCount)
  );
}

function actionOf(value: unknown, row: number): DesktopPetMotionAction | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const action = value as Record<string, unknown>;
  const blocked = action.blockedBlendFrames;
  if (
    action.id !== ACTION_IDS[row] ||
    action.row !== row ||
    typeof action.strip !== 'string' ||
    action.strip.length === 0 ||
    !validFrameCounts(action) ||
    !validTextureColumns(action.textureColumns, action.textureFrameCount) ||
    typeof action.fps !== 'number' ||
    action.fps < 3 ||
    action.fps > 30 ||
    typeof action.interpolate !== 'boolean' ||
    !validBlockedBlendFrames(blocked, action.textureFrameCount)
  ) {
    return undefined;
  }
  return {
    id: ACTION_IDS[row] ?? 'idle',
    row,
    strip: action.strip,
    keyFrameCount: Number(action.keyFrameCount),
    textureFrameCount: Number(action.textureFrameCount),
    ...(action.textureColumns === undefined ? {} : { textureColumns: action.textureColumns }),
    loopFrameCount: Number(action.loopFrameCount),
    onceFrameCount: Number(action.onceFrameCount),
    fps: action.fps,
    interpolate: action.interpolate,
    blockedBlendFrames: blocked,
  };
}

export function desktopPetMotionProfileOf(value: unknown): DesktopPetMotionProfile | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  if (
    (row.schemaVersion !== undefined && row.schemaVersion !== 1) ||
    row.renderer !== 'topos-webgl-v1' ||
    row.cellWidth !== 192 ||
    row.cellHeight !== 208 ||
    !positiveInteger(row.pixelRatio) ||
    Number(row.pixelRatio) > 4 ||
    !Array.isArray(row.actions) ||
    row.actions.length !== ACTION_IDS.length
  ) {
    return undefined;
  }
  const actions = row.actions.map(actionOf);
  if (actions.some((action) => action === undefined)) {
    return undefined;
  }
  return {
    schemaVersion: 1,
    renderer: 'topos-webgl-v1',
    cellWidth: 192,
    cellHeight: 208,
    pixelRatio: row.pixelRatio,
    actions: actions as DesktopPetMotionAction[],
  };
}

function videoActionOf(value: unknown, row: number): DesktopPetVideoAction | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const action = value as Record<string, unknown>;
  if (
    action.id !== ACTION_IDS[row] ||
    action.row !== row ||
    typeof action.src !== 'string' ||
    action.src.length === 0 ||
    typeof action.poster !== 'string' ||
    action.poster.length === 0
  ) {
    return undefined;
  }
  return {
    id: ACTION_IDS[row] ?? 'idle',
    row,
    src: action.src,
    poster: action.poster,
  };
}

export function desktopPetVideoProfileOf(value: unknown): DesktopPetVideoProfile | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const profile = value as Record<string, unknown>;
  if (
    profile.schemaVersion !== 1 ||
    profile.renderer !== 'topos-video-v1' ||
    !Array.isArray(profile.actions) ||
    profile.actions.length !== ACTION_IDS.length
  ) {
    return undefined;
  }
  const actions = profile.actions.map(videoActionOf);
  if (actions.some((action) => action === undefined)) {
    return undefined;
  }
  return {
    schemaVersion: 1,
    renderer: 'topos-video-v1',
    actions: actions as DesktopPetVideoAction[],
  };
}
