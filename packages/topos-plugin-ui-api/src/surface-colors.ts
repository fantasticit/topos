import { SURFACE_PROPERTIES } from '@topos/plugin-contract';

/** 只接受主题闭集的短颜色表达式，拒绝资源URL和注入的CSS声明。 */
export function validSurfaceColors(value: unknown): boolean {
  if (value === undefined) {
    return true;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const row = value as Record<string, unknown>;
  return Object.keys(row).every(
    (name) =>
      SURFACE_PROPERTIES.includes(name as (typeof SURFACE_PROPERTIES)[number]) &&
      typeof row[name] === 'string' &&
      row[name].length <= 256 &&
      !/[;{}]|url\s*\(/i.test(row[name]),
  );
}
