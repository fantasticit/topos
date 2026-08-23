/**
 * 预制样例（`commands/scaffold.ts`）。
 *
 * 最要紧的一条是**样例真的解析得过**：铺一份 `@topos/core` 读不出来的样例，
 * 比不铺更糟——用户会以为是运行时坏了。因此这里一律用真正的解析器去读，
 * 不做任何字符串层面的近似断言。
 *
 * 第二条是**不覆盖**：改过的样例就是用户的东西了，重跑一次 `init` 不该抹回去。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { parseExpertConfig } from '@topos/core';
import { assertTeamExpertsExist, parseTeamConfig } from '@topos/plugin-team';
// 流程的解析搬去了插件包；脚手架吐出来的那份样例模板仍要真解析得过。
import { parseWorkflowTemplate } from '@topos/plugin-workflow';

import { openProcess, openWorkspace } from '@/commands/runtime.js';
import { scaffoldWorkspace } from '@/commands/scaffold.js';

import { makeHome } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

async function scaffolded(): Promise<{
  readonly temp: TempHome;
  readonly written: readonly string[];
  readonly dir: string;
}> {
  const temp = home();
  const env = temp.env();
  const runtime = openProcess({ home: temp.home, env });
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
    });
    try {
      const written = await scaffoldWorkspace(workspace);
      return { temp, written, dir: workspace.scope.paths.dir };
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

function read(dir: string, relative: string): string {
  return fs.readFileSync(path.join(dir, relative), 'utf8');
}

describe('铺下去的样例，core 真的读得出来', () => {
  it('两个专家都解析得过，且只读那个的白名单里没有写入类工具', async () => {
    const { dir } = await scaffolded();

    const reviewer = parseExpertConfig(read(dir, 'experts/reviewer.json'), 'reviewer');
    const builder = parseExpertConfig(read(dir, 'experts/builder.json'), 'builder');

    expect(reviewer.tools).not.toContain('Write');
    expect(reviewer.tools).not.toContain('Bash');
    expect(builder.tools).toContain('Write');
  });

  it('流程模板解析得过，且带着一个真的约束标记', async () => {
    const { dir } = await scaffolded();

    const template = parseWorkflowTemplate(read(dir, 'workflows/look-first.md'), 'look-first');

    expect(template.steps.length).toBeGreaterThan(1);
    // 词法标记是约束的唯一来源：样例里必须真有一个，否则抄改的人不知道它长什么样。
    expect(template.steps.some((step) => step.required === true)).toBe(true);
  });

  it('团队配置解析得过，且它引用的专家都真的在', async () => {
    const { dir } = await scaffolded();

    const team = parseTeamConfig(read(dir, 'teams/demo/TEAM.md'), 'demo');
    const known = fs
      .readdirSync(path.join(dir, 'experts'))
      .map((name) => name.replace(/\.json$/u, ''));

    // 引用了不存在的专家会让整个团队装不起来——样例绝不能是这样。
    expect(() => {
      assertTeamExpertsExist(team, known);
    }).not.toThrow();
    expect(team.members.length).toBeGreaterThan(0);
  });
});

describe('铺设是幂等的', () => {
  it('第一次报出铺了哪些文件', async () => {
    const { written } = await scaffolded();

    expect(written.length).toBeGreaterThan(0);
  });

  it('已经存在的文件不被覆盖，第二次一个都不写', async () => {
    const temp = home();
    const env = temp.env();
    const runtime = openProcess({ home: temp.home, env });
    try {
      const workspace = await openWorkspace(runtime, {
        userId: 'local',
        workspaceId: 'default',
        createIfMissing: true,
      });
      try {
        await scaffoldWorkspace(workspace);
        const target = path.join(workspace.scope.paths.workflows, 'look-first.md');
        fs.writeFileSync(target, '---\ndescription: 我自己改的\n---\n\n## 一步\n', 'utf8');

        const second = await scaffoldWorkspace(workspace);

        expect(second).toEqual([]);
        expect(fs.readFileSync(target, 'utf8')).toContain('我自己改的');
      } finally {
        workspace.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });
});
