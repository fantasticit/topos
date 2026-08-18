import { describe, expect, it } from 'vitest';

import { BUILTIN_PROMPTS_DIR, promptFlagsOf, type PromptFlags } from '@/composition';
import { assemblePrompt, loadPromptSections } from '@/prompt';
import { createNodePromptFileSystem } from '@/node/prompt-fs';

// 清单变量与 `workspaceRoot` 同一个先例：全量装配确实需要它们，给个假值即可。
const VARS = { workspaceRoot: '/tmp/ws', skillCatalog: '- 某技能', expertCatalog: '- 某专家' };

function off(): PromptFlags {
  return promptFlagsOf({ tools: [], artifactTools: false });
}

async function assembleWith(patch: Partial<PromptFlags>) {
  const sections = await loadPromptSections(createNodePromptFileSystem(), BUILTIN_PROMPTS_DIR);
  return assemblePrompt(sections, { flags: { ...off(), ...patch }, vars: VARS });
}

describe('能力节按标志开关', () => {
  it('work 为假则工作项节一个字都不在；为真则必在', async () => {
    const closed = await assembleWith({});
    const opened = await assembleWith({ work: true });

    expect(closed.sections.some((section) => section.id === 'work')).toBe(false);
    expect(closed.text).not.toContain('awaiting-user:');
    expect(opened.sections.some((section) => section.id === 'work')).toBe(true);
    expect(opened.text).toContain('awaiting-user:');
  });

  it('approval 为假则审批节一个字都不在；为真则必在', async () => {
    const closed = await assembleWith({});
    const opened = await assembleWith({ work: true, approval: true });

    expect(closed.sections.some((section) => section.id === 'approval')).toBe(false);
    expect(closed.text).not.toContain('先登记为等待审批');
    expect(opened.sections.some((section) => section.id === 'approval')).toBe(true);
    expect(opened.text).toContain('先登记为等待审批');
  });

  it('skills 为假则技能节一个字都不在；为真则必在', async () => {
    const closed = await assembleWith({});
    const opened = await assembleWith({ skills: true });

    expect(closed.sections.some((section) => section.id === 'skills')).toBe(false);
    expect(closed.text).not.toContain('按名加载');
    expect(opened.sections.some((section) => section.id === 'skills')).toBe(true);
    expect(opened.text).toContain('按名加载');
  });

  it('workflow 为假则流程节一个字都不在；为真则必在', async () => {
    const closed = await assembleWith({});
    const opened = await assembleWith({ work: true, workflow: true });

    expect(closed.sections.some((section) => section.id === 'workflow')).toBe(false);
    expect(closed.text).not.toContain('[必经]');
    expect(opened.sections.some((section) => section.id === 'workflow')).toBe(true);
    expect(opened.text).toContain('[必经]');
  });

  it('artifacts 为假则产物节一个字都不在；为真则必在', async () => {
    const closed = await assembleWith({});
    const opened = await assembleWith({ artifacts: true });

    expect(closed.sections.some((section) => section.id === 'artifacts')).toBe(false);
    /*
     * 判据是 `artifact_publish` 而不是 `out/`：目录约定住在**恒启用**的工作区节里
     * （模型无论装没装产物工具都得知道东西往哪写），拿 `out/` 当产物节的指纹会永远为真。
     * 这不是放宽断言，是把它挪到有区分力的那一层。
     */
    expect(closed.text).not.toContain('artifact_publish');
    expect(opened.sections.some((section) => section.id === 'artifacts')).toBe(true);
    expect(opened.text).toContain('out/');
  });

  it('subagent 为假则子代理节一个字都不在；为真则必在', async () => {
    const closed = await assembleWith({});
    const opened = await assembleWith({ subagent: true });

    expect(closed.sections.some((section) => section.id === 'subagent')).toBe(false);
    expect(closed.text).not.toContain('输入输出比');
    expect(opened.sections.some((section) => section.id === 'subagent')).toBe(true);
    expect(opened.text).toContain('输入输出比');
  });

  it('compaction 为假则上下文节一个字都不在；为真则必在', async () => {
    const closed = await assembleWith({});
    const opened = await assembleWith({ compaction: true });

    expect(closed.sections.some((section) => section.id === 'context')).toBe(false);
    expect(closed.text).not.toContain('压缩历史');
    expect(opened.sections.some((section) => section.id === 'context')).toBe(true);
    expect(opened.text).toContain('压缩历史');
  });
});
