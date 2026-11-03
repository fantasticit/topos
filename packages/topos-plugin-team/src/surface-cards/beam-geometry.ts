/** 亮头按像素定长，周长随卡的实际尺寸变化。 */
export function beamGeometryOf(width: number, height: number, radius: number) {
  const safeWidth = Math.max(2, width);
  const safeHeight = Math.max(2, height);
  const safeRadius = Math.max(0, Math.min(radius, safeWidth / 2 - 1, safeHeight / 2 - 1));
  const perimeter = 2 * (safeWidth + safeHeight - 4 * safeRadius) + 2 * Math.PI * safeRadius;
  const dash = Math.min(72, perimeter / 3);
  return { radius: safeRadius, perimeter, dash, gap: perimeter - dash };
}
