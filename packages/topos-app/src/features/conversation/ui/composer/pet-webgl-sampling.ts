export function petAnimationSample(
  elapsed: number,
  frameDuration: number,
  frameCount: number,
  loop: boolean,
): { readonly frame: number; readonly complete: boolean } {
  if (frameDuration <= 0 || frameCount <= 1) {
    return { frame: 0, complete: false };
  }
  const elapsedFrame = Math.floor(Math.max(0, elapsed) / frameDuration);
  if (loop) {
    return { frame: elapsedFrame % frameCount, complete: false };
  }
  return { frame: Math.min(elapsedFrame, frameCount - 1), complete: elapsedFrame >= frameCount };
}

export interface PetAnimationBlendSample {
  readonly frame: number;
  readonly nextFrame: number;
  readonly progress: number;
  readonly complete: boolean;
}

/** 按绝对时间取得相邻两帧与补间进度；循环末帧会自然衔接首帧。 */
export function petAnimationBlendSample(
  elapsed: number,
  frameDuration: number,
  frameCount: number,
  loop: boolean,
  blockedBlendFrames: readonly number[] = [],
): PetAnimationBlendSample {
  const sample = petAnimationSample(elapsed, frameDuration, frameCount, loop);
  if (frameDuration <= 0 || frameCount <= 1 || sample.complete) {
    return { ...sample, nextFrame: sample.frame, progress: 0 };
  }
  if (blockedBlendFrames.includes(sample.frame)) {
    return { ...sample, nextFrame: sample.frame, progress: 0 };
  }
  const progress = (Math.max(0, elapsed) % frameDuration) / frameDuration;
  if (loop) {
    return { ...sample, nextFrame: (sample.frame + 1) % frameCount, progress };
  }
  return {
    ...sample,
    nextFrame: Math.min(sample.frame + 1, frameCount - 1),
    progress: sample.frame === frameCount - 1 ? 0 : progress,
  };
}

export function petTextureRegion(source: {
  readonly columns: number;
  readonly rows: number;
  readonly row: number;
  readonly frame: number;
  readonly linearFrames?: boolean | undefined;
}) {
  const column = source.linearFrames === true ? source.frame % source.columns : source.frame;
  const row =
    source.linearFrames === true
      ? source.row + Math.floor(source.frame / source.columns)
      : source.row;
  return {
    offsetX: column / source.columns,
    offsetY: row / source.rows,
    scaleX: 1 / source.columns,
    scaleY: 1 / source.rows,
  };
}

export function petTextureFitsLimit(
  size: { readonly width: number; readonly height: number },
  maxTextureSize: number,
): boolean {
  return size.width <= maxTextureSize && size.height <= maxTextureSize;
}
