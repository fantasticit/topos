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
