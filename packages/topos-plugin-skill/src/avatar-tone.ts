/**
 * 名称决定头像兜底色调；Node control 与界面共用这段纯逻辑。
 * 对 `control/rules/ux-design-principles.md` 2.3「颜色留给状态」的有意豁免（design §4）：
 * 色相只取自名称哈希，同名同色，不随运行状态变化，因此不会被误读成状态。
 */
export const AVATAR_TONES = [
  'blue',
  'violet',
  'teal',
  'amber',
  'green',
  'rose',
  'cyan',
  'indigo',
] as const;
export type AvatarTone = (typeof AVATAR_TONES)[number];

/** FNV-1a 取模八档。 */
export function toneOf(name: string): AvatarTone {
  let hash = 0x811c9dc5;
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length] as AvatarTone;
}
