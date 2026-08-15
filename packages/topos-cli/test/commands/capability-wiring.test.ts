/**
 * 四块可选能力**真的装到了模型面前**（工作项 / 子代理 / 流程 / 团队）。
 *
 * 这条以前是整块断的，且断法与记忆那次一模一样：`@topos/core` 把每块都做成显式
 * 开关（不给配置即整块不装），而命令行一个都没拨。后果没有任何现象——工具表里
 * 少几条、提示词里少几节，模型不报错，它只会如实告诉用户"我做不到"。
 * 实测截图里那句「我的工具集里没有派生子代理的能力」就是这么来的。
 *
 * 断言落在两处，缺一不可：
 *
 *  1. **模型请求的工具表**——能力有没有真的到模型手上；
 *  2. **会话日志里 `system.prompt` 的 `sections`**——提示词那一节有没有装上。
 *     用结构化的节清单而不是正文措辞：文案改一次就得改一次用例，
 *     而那样的用例只会拖着人不敢改提示词。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { openSessionLog } from '@topos/core';

import { runCli } from '@/cli.js';
import { ENV_KEYS } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { openProcess, openWorkspace } from '@/commands/runtime.js';
import { scaffoldWorkspace } from '@/commands/scaffold.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { FakeModel, TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const SESSION_ID = 'sess-caps';
const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

async function runOnce(
  temp: TempHome,
  extra: Readonly<Record<string, string>> = {},
): Promise<{ model: FakeModel; env: Readonly<Record<string, string>> }> {
  const env = temp.env(extra);
  const model = fakeModel([saysTurn('好')]);
  await runCli(['run', '干点活', '--session', SESSION_ID], SILENT, {
    env,
    now: () => FIXED_TS,
    connect: createInProcessConnector({ modelTransport: model, now: () => FIXED_TS }),
  });
  return { model, env };
}

function toolNames(model: FakeModel): readonly string[] {
  return (model.requests[0]?.tools ?? []).map((one) => one.name);
}

/** 本次装配用了哪几节提示词。**结构化**，不看正文一个字。 */
async function sectionsOf(env: Readonly<Record<string, string>>): Promise<readonly string[]> {
  const runtime = openProcess({ home: env[ENV_KEYS.home] as string, env });
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: false,
    });
    try {
      const records = await openSessionLog({
        store: workspace.events,
        sessionId: SESSION_ID,
      }).records();
      for (const record of records) {
        if (record.value.type === 'system.prompt') {
          // 记的是各节的绝对路径；这里只留文件名——断言不该跟着别人的目录布局走。
          return (record.value.sections ?? []).map((one) => one.split(/[\\/]/).pop() ?? one);
        }
      }
      return [];
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

describe('缺省装配：四块能力都在模型手上', () => {
  it('工具表里有工作项、子代理、流程与记忆四组', async () => {
    const temp = home();

    const { model } = await runOnce(temp);
    const names = toolNames(model);

    expect(names).toContain('work_create');
    expect(names).toContain('subagent_start');
    expect(names).toContain('workflow_load');
    expect(names).toContain('memory_write');
  });

  it('提示词里对应的几节也装上了——有工具而没说明，模型未必会用', async () => {
    const temp = home();

    const { env } = await runOnce(temp);
    const sections = await sectionsOf(env);

    expect(sections).toContain('24-work.md');
    expect(sections).toContain('25-memory.md');
    expect(sections).toContain('30-workflow.md');
    expect(sections).toContain('34-subagent.md');
  });

  /**
   * 审批那一节的启用条件是 `work && (permission || ask)`。命令行一直传着应答通道，
   * 却因为没装工作项而连带丢了这一节——一个开关拉低了两节，这正是它值得单独钉住的理由。
   */
  it('审批那一节跟着工作项一起回来了', async () => {
    const temp = home();

    const { env } = await runOnce(temp);

    expect(await sectionsOf(env)).toContain('26-approval.md');
  });
});

describe('每块都关得掉', () => {
  it('关掉工作项，工作项与流程一起消失——流程没有可落的地方', async () => {
    const temp = home();

    const { model, env } = await runOnce(temp, { [ENV_KEYS.work]: '0' });
    const names = toolNames(model);

    expect(names).not.toContain('work_create');
    expect(names).not.toContain('workflow_load');
    const sections = await sectionsOf(env);
    expect(sections).not.toContain('24-work.md');
    expect(sections).not.toContain('30-workflow.md');
  });

  it('关掉子代理，只有子代理消失', async () => {
    const temp = home();

    const { model, env } = await runOnce(temp, { [ENV_KEYS.subagent]: '0' });

    expect(toolNames(model)).not.toContain('subagent_start');
    expect(toolNames(model)).toContain('work_create');
    expect(await sectionsOf(env)).not.toContain('34-subagent.md');
  });

  it('关掉流程，工作项还在', async () => {
    const temp = home();

    const { model } = await runOnce(temp, { [ENV_KEYS.workflow]: '0' });

    expect(toolNames(model)).not.toContain('workflow_load');
    expect(toolNames(model)).toContain('work_create');
  });
});

describe('团队要一个真的定义，不凭空造身份', () => {
  it('没点名团队即单人会话：没有黑板', async () => {
    const temp = home();

    const { model, env } = await runOnce(temp);

    expect(toolNames(model)).not.toContain('blackboard_write');
    expect(await sectionsOf(env)).not.toContain('35-team.md');
  });

  it('点名了一个工作区里并不存在的团队：**如实报错**，不是静默退回单人', async () => {
    const temp = home();

    const code = await runCli(['run', '干点活', '--session', 'sess-noteam'], SILENT, {
      env: temp.env({ [ENV_KEYS.team]: '并不存在的团队' }),
      now: () => FIXED_TS,
      connect: createInProcessConnector({ modelTransport: fakeModel([saysTurn('好')]) }),
    });

    // 静默退回单人会话的话，用户会以为自己在带队，而黑板上一个字都不会有。
    expect(code).not.toBe(0);
  });
});

describe('样例铺好之后，团队与专家真的用得上', () => {
  it('点名铺好的那个团队：黑板与团队那一节都在', async () => {
    const temp = home();
    const env = temp.env({ [ENV_KEYS.team]: 'demo' });
    // 先把工作区建出来并铺样例——`topos init` / `ws new` 走的是同一个函数。
    const runtime = openProcess({ home: temp.home, env });
    try {
      const workspace = await openWorkspace(runtime, {
        userId: 'local',
        workspaceId: 'default',
        createIfMissing: true,
      });
      try {
        await scaffoldWorkspace(workspace);
      } finally {
        workspace.dispose();
      }
    } finally {
      runtime.dispose();
    }

    const model = fakeModel([saysTurn('好')]);
    await runCli(['run', '干点活', '--session', SESSION_ID], SILENT, {
      env,
      now: () => FIXED_TS,
      connect: createInProcessConnector({ modelTransport: model, now: () => FIXED_TS }),
    });

    expect(toolNames(model)).toContain('blackboard_write');
    expect(await sectionsOf(env)).toContain('35-team.md');
  });
});

describe('技能安装工具接到了模型手上', () => {
  it('缺省装上 `skill_install`', async () => {
    const temp = home();

    const { model } = await runOnce(temp);

    // 模型用 `Bash` 跑 `topos skill add` 必然失败：技能装在 `<ws>/skills/`，
    // 而沙箱的可写边界是 `<ws>/files/`。这个工具是它唯一走得通的路。
    expect(toolNames(model)).toContain('skill_install');
  });

  it('关得掉', async () => {
    const temp = home();

    const { model } = await runOnce(temp, { [ENV_KEYS.skillInstall]: '0' });

    expect(toolNames(model)).not.toContain('skill_install');
  });
});
