export interface ProjectSkill {
  readonly name: string;
  readonly description: string;
}

export interface ParsedSkillDocument extends ProjectSkill {
  readonly frontmatter: string;
  readonly body: string;
}

export function parseSkillDocument(text: string, source: string): ParsedSkillDocument;
export function syncProjectSkills(options: {
  readonly repoRoot: string;
  readonly mode: 'check' | 'write';
}): string[];
