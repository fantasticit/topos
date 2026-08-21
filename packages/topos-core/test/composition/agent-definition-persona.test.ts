/**
 * 端到端：**一份真的 `agents/x.md` 的正文替换掉了 `persona` 那一节**
 * （`topos-expert-market` 顺序表第 3 步的判据）。
 *
 * 这一份与 `prompt-override-wiring.test.ts` 的分工不同，别合并：
 *
 *  - 那一份从 `AgentConfig.promptOverrides` 起跳——证明**覆盖机制**接上了。
 *  - 这一份从**盘上的一份 md 文件**起跳，走 `parseAgentDefinition` → `AgentConfig.expert`
 *    → `recordPrompt` → 落盘的 `system.prompt` 事件——证明**供给方**接上了。
 *    缺了它，解析器就是一个有实现、有用例、零调用者的东西（本仓出过一次：
 *    `orphanJobsOf`）。
 *
 * **装配面里必须真有一节 persona**，否则这条用例证明不了任何事：core 自带的
 * `prompts/` 里没有人格节（它住在宿主），不铺一份的话"换掉了"与"本来就没有"
 * 长得一模一样。因此下面先造一台装了人格节的宿主。
 *
 * 最要害的一条是 `M1b`：**正文若退化成"另加一节"而不是"替换"，这里必须红。**
 * 那个失败形态 id 不同、order 合法、装配成功、零报错——它不响，所以只有断言
 * 「原来那一节的正文不在了」才咬得住。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { parseAgentDefinition, personaOverrideOf } from '@/expert/agent-file';
import { CORE_ORIGIN } from '@/prompt';

import { textStep, userInput } from '../loop/support';
import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;
let scratch = '';

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
  if (scratch !== '') {
    await rm(scratch, { recursive: true, force: true });
    scratch = '';
  }
});

/** 宿主那一节人格的关键句，与 `packages/topos-host/prompts/05-persona.md` 同形。 */
const HOST_PERSONA = '你是 **Topos，用户的智能管家**。';

/** 一份 agent 定义的关键句。**用例自己的夹具**，不是 `third/` 里那份。 */
const AGENT_PERSONA = '你是 UI Designer，只做界面，不碰构建脚本。';

const AGENT_FILE = [
  '---',
  'name: ui-designer',
  'description: 界面设计专家，做设计系统与组件库',
  'maxTurns: 200',
  'color: purple',
  'emoji: 🎨',
  '---',
  '',
  '# UI Designer',
  '',
  AGENT_PERSONA,
  '',
].join('\n');

/**
 * 铺一台装了人格节的宿主。
 *
 * **目录不在夹具的 home 里**：夹具的 `cleanup` 会把 home 整个删掉，而提示词目录
 * 要活到装配那一刻之后。
 */
async function hostPromptDir(): Promise<string> {
  scratch = await mkdtemp(path.join(tmpdir(), 'topos-agent-md-'));
  const dir = path.join(scratch, 'host-prompts');
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, '05-persona.md'),
    `---\nid: persona\norder: 5\n---\n\n## 你是谁\n\n${HOST_PERSONA}\n`,
  );
  return dir;
}

/** 铺一份 agent 定义：`<home>/experts/ui-designer/agents/ui-designer.md`。 */
async function agentFile(home: string): Promise<string> {
  const dir = path.join(home, 'experts', 'ui-designer', 'agents');
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, 'ui-designer.md');
  await writeFile(file, AGENT_FILE);
  return file;
}

async function systemPromptOf(current: AgentFixture): Promise<{
  readonly text: string;
  readonly sections: readonly string[];
}> {
  const event = (await current.records()).find((one) => one.type === 'system.prompt');
  if (event === undefined || event.type !== 'system.prompt') {
    throw new Error('应当记下系统提示词');
  }
  return { text: event.text, sections: event.sections ?? [] };
}

describe('端到端：agents/x.md 的正文替换 persona', () => {
  it('装配之后 system.prompt 里有它的正文，而宿主那一节人格不在了', async () => {
    const dirs = [{ dir: await hostPromptDir(), origin: CORE_ORIGIN }];
    fixture = await makeAgentFixture({ attempts: [textStep('好')], promptDirs: dirs });
    const file = await agentFile(fixture.home);
    const definition = parseAgentDefinition(file, AGENT_FILE);

    await fixture.agent({ expert: { definition } }).start({ input: userInput('做') });
    const prompt = await systemPromptOf(fixture);

    expect(prompt.text).toContain(AGENT_PERSONA);
    // **这一条是 M1b**：退化成"另加一节"时上面那条照样绿，只有它会红。
    expect(prompt.text).not.toContain(HOST_PERSONA);
    expect(prompt.sections).toContain(file);
  });

  it('不给 agent 定义时，宿主那一节人格照常在场——今天的调用方一行不改', async () => {
    const dirs = [{ dir: await hostPromptDir(), origin: CORE_ORIGIN }];
    fixture = await makeAgentFixture({ attempts: [textStep('好')], promptDirs: dirs });

    await fixture.agent({}).start({ input: userInput('做') });
    const prompt = await systemPromptOf(fixture);

    expect(prompt.text).toContain(HOST_PERSONA);
    expect(prompt.text).not.toContain(AGENT_PERSONA);
  });

  it('宿主自己也点名 persona 时装配失败，不是后来的悄悄顶掉先来的', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const file = await agentFile(fixture.home);
    const definition = parseAgentDefinition(file, AGENT_FILE);
    const agent = fixture.agent({
      expert: { definition },
      promptOverrides: [personaOverrideOf(definition)],
    });

    await expect(agent.start({ input: userInput('做') })).rejects.toMatchObject({
      code: 'DUPLICATE_SECTION_ID',
    });
  });
});
