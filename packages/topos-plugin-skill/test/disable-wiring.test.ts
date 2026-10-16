/**
 * 停用接线：状态文档 → 下一轮物化 → `Skill` 工具、名称索引、`@skill{}`、会话日志。
 *
 * 全部从插件入口装配出来的贡献开始，不直接调内部函数——「有实现、有用例、全仓零调用者」
 * 是这个仓库真出现过的失败形态。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { assemblePrompt, parsePromptSection, recordSystemPrompt } from '@topos/core';
import type {
  PluginExternalInputContribution,
  PluginRegistrar,
  PluginRunContribution,
} from '@topos/plugin-node-api';
import { readFile } from 'node:fs/promises';

import plugin from '@/plugin';
import { SKILL_PROMPTS_DIR, SKILL_PROMPT_FLAG, SKILL_CONFIG_KEY } from '@/runtime';
import type { SkillSource } from '@/ports';
import { setSkillEnabled } from '@/state';
import { USER_SKILLS_DIRNAME } from '@/source';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function contributions() {
  const registered = new Map<string, unknown>();
  void plugin.activate({
    register: (kind: string, id: string, value: unknown) => {
      registered.set(`${kind}:${id}`, value);
    },
  } as unknown as PluginRegistrar);
  return {
    run: registered.get('run:skill-runtime') as PluginRunContribution,
    mention: registered.get('input-transform:skill-mention') as PluginExternalInputContribution,
    reservations: registered.get('app-action:skill-command-reservations') as {
      reservedCommandNames(context: { workspace: unknown }): Promise<readonly string[]>;
    },
  };
}

async function plant(name: string): Promise<void> {
  const dir = path.join(fixture!.workspace.scope.dir, USER_SKILLS_DIRNAME, name);
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${name}。\n---\n正文`,
  );
}

async function materialize() {
  const result = await contributions().run.materialize({
    workspace: fixture!.workspace,
    expertPackages: [],
    experts: {} as never,
    model: {},
    policy: {},
  });
  return result;
}

describe('停用的技能不再进入下一轮运行', () => {
  it('Skill 工具的来源与名称索引来自同一份快照，且都不含停用的技能', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await plant('demo-off');
    await plant('demo-on');
    await setSkillEnabled(fixture.runtime.docs, 'u1', 'demo-off', false);

    const result = await materialize();
    const skills = (result.extensions?.[SKILL_CONFIG_KEY] as { skills: SkillSource }).skills;

    expect(await skills.list()).toContain('demo-on');
    expect(await skills.list()).not.toContain('demo-off');
    expect(await skills.load('demo-off')).toBeNull();
    expect(await skills.dirOf?.('demo-off')).toBeNull();
    expect(result.promptVars?.skillRoster).toContain('demo-on');
    expect(result.promptVars?.skillRoster).not.toContain('demo-off');
  });

  it('内置技能同样可以停用', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const before = await materialize();
    expect(before.promptVars?.skillRoster).toContain('minimax-pdf');

    await setSkillEnabled(fixture.runtime.docs, 'u1', 'minimax-pdf', false);

    expect((await materialize()).promptVars?.skillRoster).not.toContain('minimax-pdf');
  });

  it('状态文档损坏时按全部启用处理，目录不消失', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await plant('demo-on');
    await fixture.runtime.docs.write('users/u1/skills/state.json', '{oops');

    expect((await materialize()).promptVars?.skillRoster).toContain('demo-on');
  });

  it('停用前后各跑一轮：会话日志里有两条 system.prompt，后一条的名称索引不含它', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await plant('demo-off');
    const file = path.join(SKILL_PROMPTS_DIR, '56-skills.md');
    const section = parsePromptSection(file, await readFile(file, 'utf8'));
    const always = { id: 'always', order: 1, render: () => '恒在', source: 'test://always' };
    const assemble = async () =>
      assemblePrompt([always, section], {
        flags: { [SKILL_PROMPT_FLAG]: true },
        vars: (await materialize()).promptVars ?? {},
      });

    await recordSystemPrompt(fixture.session.log, await assemble());
    await setSkillEnabled(fixture.runtime.docs, 'u1', 'demo-off', false);
    await recordSystemPrompt(fixture.session.log, await assemble());

    const prompts = (await fixture.records()).flatMap((event) =>
      event.type === 'system.prompt' ? [event.text] : [],
    );
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain('demo-off');
    expect(prompts[1]).not.toContain('demo-off');
  });

  it('@skill{} 引用已停用的技能被拒绝并说明已停用；引用不存在的技能仍是「没有找到」', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await plant('demo-off');
    await setSkillEnabled(fixture.runtime.docs, 'u1', 'demo-off', false);
    const { mention } = contributions();

    const failureOf = async (text: string): Promise<string> =>
      Promise.resolve(mention.transform(fixture!.session, text)).catch(
        (error: Error) => error.message,
      );
    const off = await failureOf('请用 @skill{demo-off}');
    const missing = await failureOf('请用 @skill{nope-nope}');

    expect(off).toContain('已停用');
    expect(missing).toContain('没有找到');
    expect(missing).not.toContain('已停用');
  });

  it('@skill{} 引用启用的技能仍然解析为正文路径', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await plant('demo-on');

    const text = await contributions().mention.transform(fixture.session, '@skill{demo-on}');

    expect(text).toContain('SKILL.md');
  });

  it('斜杠命令保留名仍包含已停用的技能，启用时不会撞名', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await plant('demo-off');
    await setSkillEnabled(fixture.runtime.docs, 'u1', 'demo-off', false);

    expect(
      await contributions().reservations.reservedCommandNames({ workspace: fixture.workspace }),
    ).toContain('demo-off');
  });
});
