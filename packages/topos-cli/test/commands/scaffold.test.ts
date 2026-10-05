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
  it('第一次只返回两个 Agent 与团队的精确路径，不创建扁平 workflow', async () => {
    const { dir, written } = await scaffolded();

    expect([...written].sort()).toEqual(
      [
        path.join('experts', 'reviewer.json'),
        path.join('experts', 'builder.json'),
        path.join('teams', 'demo', 'TEAM.md'),
      ].sort(),
    );
    expect(fs.existsSync(path.join(dir, 'workflows', 'look-first.md'))).toBe(false);
  });

  it('既有 legacy 与合法 workflow 的目录和字节都不删不覆', async () => {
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
        const legacy = path.join(workspace.scope.paths.workflows, 'look-first.md');
        const owned = path.join(workspace.scope.paths.workflows, 'kept', 'WORKFLOW.md');
        fs.mkdirSync(path.dirname(owned), { recursive: true });
        fs.writeFileSync(legacy, 'legacy bytes\n', 'utf8');
        fs.writeFileSync(owned, 'owned bytes\n', 'utf8');

        await scaffoldWorkspace(workspace);

        expect(fs.readFileSync(legacy, 'utf8')).toBe('legacy bytes\n');
        expect(fs.readFileSync(owned, 'utf8')).toBe('owned bytes\n');
        expect(fs.readdirSync(workspace.scope.paths.workflows).sort()).toEqual([
          'kept',
          'look-first.md',
        ]);
      } finally {
        workspace.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });

  it('已经存在的 Agent 文件不被覆盖，第二次一个都不写', async () => {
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
        const target = path.join(workspace.scope.paths.experts, 'reviewer.json');
        fs.writeFileSync(target, '{"name":"我自己改的"}\n', 'utf8');

        const second = await scaffoldWorkspace(workspace);

        expect(second).toEqual([]);
        expect(fs.readFileSync(target, 'utf8')).toBe('{"name":"我自己改的"}\n');
      } finally {
        workspace.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });
});
