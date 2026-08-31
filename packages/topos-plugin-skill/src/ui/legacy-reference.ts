/** 只恢复旧日志的技能胶囊，不读取当前运行时命令表，也不改持久事实。 */
export function parseLegacySkillReference(
  text: string,
): { id: string; label: string; rest: string } | undefined {
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/u.exec(text.trim());
  const id = match?.[1];
  return id === undefined ? undefined : { id, label: id, rest: (match?.[2] ?? '').trim() };
}
