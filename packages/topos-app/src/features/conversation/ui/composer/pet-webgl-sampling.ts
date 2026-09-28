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
