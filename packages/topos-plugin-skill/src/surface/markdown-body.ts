const FRONTMATTER = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

/** 技能头是给运行时读的配置；详情只展示给人读的 Markdown 正文。 */
export function readableSkillBody(body: string): string {
  const stripped = body.replace(FRONTMATTER, '');
  return stripped.trim() === '' ? body : stripped;
}
