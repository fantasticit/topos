const NAMED_TONES = ['blue', 'violet', 'teal', 'amber', 'green', 'cyan'] as const;

/** 同名恒定，保持记忆标签在迁移前后的辨识度。 */
export function toneOfName(name: string): string {
  let hash = 0;
  for (const ch of name) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) % 1_000_003;
  }
  return NAMED_TONES[hash % NAMED_TONES.length] ?? 'slate';
}
