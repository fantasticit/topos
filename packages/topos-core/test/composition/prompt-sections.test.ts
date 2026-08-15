import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  assembleAgentPrompt,
  BUILTIN_OPTIONAL_PROMPTS_DIR,
  CompositionError,
  createProcessContext,
  isCompositionError,
  openWorkspaceContext,
  promptFlagsOf,
  type ProcessContext,
} from '@/composition';
import { createNodePromptFileSystem } from '@/node/prompt-fs';
import { loadPromptSections, parsePromptSection } from '@/prompt';

import { dropHome, makeHome } from './support';

const RESEARCH = `---
id: research-discipline
order: 92
---
先核对来源再下结论。
`;
const STYLE = `---
id: terse-style
order: 94
---
回答尽量短。
`;

let home = '';
let runtime: ProcessContext;

beforeEach(async () => {
  home = await makeHome('prompt-sections');
  runtime = createProcessContext({ home });
});

afterEach(async () => {
  runtime.dispose();
  await dropHome(home);
});

async function writeOptional(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, '92-research-discipline.md'), RESEARCH);
  await writeFile(path.join(dir, '94-terse-style.md'), STYLE);
  return dir;
}

describe('组合根：专家挑选 optional 节', () => {
  it('只有被 expert.promptSections 点名的 optional 节才参与装配', async () => {
    const optionalDir = await writeOptional(path.join(home, 'optional'));
    const core = [
      parsePromptSection(
        '/prompts/00-identity.md',
        '---\nid: identity\norder: 0\n---\n运行时事实。\n',
      ),
    ];

    const assembled = await assembleAgentPrompt({
      fs: createNodePromptFileSystem(),
      core,
      optionalDir,
      expertSections: ['research-discipline'],
      flags: promptFlagsOf({ artifactTools: false }),
      vars: { workspaceRoot: '/tmp/ws' },
    });

    expect(assembled.sections.map((section) => section.id)).toEqual([
      'identity',
      'research-discipline',
    ]);
    expect(assembled.text).not.toContain('回答尽量短');
  });

  it('专家清单写上能力节 id 时装配报错，并说明该节由能力决定', async () => {
    const optionalDir = await writeOptional(path.join(home, 'optional'));
    const core = [
      parsePromptSection('/prompts/24-work.md', '---\nid: work\norder: 24\n---\n工作项。\n'),
    ];

    await expect(
      assembleAgentPrompt({
        fs: createNodePromptFileSystem(),
        core,
        optionalDir,
        expertSections: ['work'],
        flags: promptFlagsOf({ work: {} }),
        vars: { workspaceRoot: '/tmp/ws' },
      }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        isCompositionError(error, 'CAPABILITY_SECTION_NOT_PICKABLE') &&
        error.message.includes('由能力决定'),
    );
  });

  it('清单里出现 optional/ 下不存在的 id 时报错，不静默少一节', async () => {
    const optionalDir = await writeOptional(path.join(home, 'optional'));
    const core = [
      parsePromptSection(
        '/prompts/00-identity.md',
        '---\nid: identity\norder: 0\n---\n运行时事实。\n',
      ),
    ];

    await expect(
      assembleAgentPrompt({
        fs: createNodePromptFileSystem(),
        core,
        optionalDir,
        expertSections: ['does-not-exist'],
        flags: promptFlagsOf({ artifactTools: false }),
        vars: { workspaceRoot: '/tmp/ws' },
      }),
    ).rejects.toBeInstanceOf(CompositionError);

    await expect(
      assembleAgentPrompt({
        fs: createNodePromptFileSystem(),
        core,
        optionalDir,
        expertSections: ['does-not-exist'],
        flags: promptFlagsOf({ artifactTools: false }),
        vars: { workspaceRoot: '/tmp/ws' },
      }),
    ).rejects.toMatchObject({ code: 'OPTIONAL_SECTION_NOT_FOUND' });
  });

  it('不给专家配置时行为不变：optional 目录一节都不进来', async () => {
    const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
    const optional = await loadPromptSections(
      workspace.process.promptFs,
      BUILTIN_OPTIONAL_PROMPTS_DIR,
    );
    const assembled = await assembleAgentPrompt({
      fs: workspace.process.promptFs,
      core: await workspace.prompts.sections(),
      optionalDir: BUILTIN_OPTIONAL_PROMPTS_DIR,
      flags: promptFlagsOf({ artifactTools: false }),
      vars: { workspaceRoot: workspace.scope.root },
    });

    expect(
      optional.every((section) => !assembled.sections.some((entry) => entry.id === section.id)),
    ).toBe(true);
  });
});
