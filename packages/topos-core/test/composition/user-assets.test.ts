/**
 * **技能与专家分三层：包自带 → `~/.topos` 用户级 → 工作区级。**
 *
 * 用户装一个新技能，落点是 `<home>/skills/`——那是"这个人有哪些技能"，跟着人走，
 * 不跟着某一个工作区走。装在工作区里的话，换个工作区就得再装一遍，而用户并不认为
 * 自己换了个人。
 *
 * 工作区级那一层仍然保留（同名压过用户级）：某个项目要一份特制的技能时，
 * 不必去改全局那份、也不必给它另起一个名字。
 *
 * 覆盖方向必须是 **工作区 > 用户 > 内置**：越靠近具体场景的越说了算。反过来的话，
 * 用户改了全局技能，某个工作区里却还在用包自带的那份，且看不出为什么。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createProcessContext, openWorkspaceContext } from '@/composition';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-user-assets-'));
  dirs.push(made);
  return made;
}

/** 往 `<home>/skills/<name>/SKILL.md` 放一份——这正是"装一个技能"之后盘上的样子。 */
async function plantUserSkill(home: string, name: string, body: string): Promise<void> {
  const dir = path.join(home, 'skills', name);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'SKILL.md'), body, 'utf8');
}

async function plantWorkspaceSkill(root: string, name: string, body: string): Promise<void> {
  const dir = path.join(root, name);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'SKILL.md'), body, 'utf8');
}

describe('用户级技能', () => {
  it('装在 ~/.topos/skills 里的，任何工作区都看得见', async () => {
    const home = await tempHome();
    await plantUserSkill(home, '我装的', '---\nname: 我装的\ndescription: 用户级。\n---\n');
    const runtime = createProcessContext({ home });
    try {
      const ws = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
      try {
        expect(await ws.skills.list()).toContain('我装的');
        expect(await ws.skills.load('我装的')).toContain('用户级');
      } finally {
        ws.dispose();
      }
      // 换一个工作区仍然看得见——技能跟着人走，不跟着工作区走。
      const other = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w2' });
      try {
        expect(await other.skills.list()).toContain('我装的');
      } finally {
        other.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });

  it('用户级压过包自带的同名——用户改了就该以他改的为准', async () => {
    const home = await tempHome();
    await plantUserSkill(home, 'research', '我自己改的那一版');
    const runtime = createProcessContext({ home });
    try {
      const ws = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
      try {
        expect(await ws.skills.load('research')).toBe('我自己改的那一版');
        // 清单里仍只有一个 research：三层并集要去重。
        expect((await ws.skills.list()).filter((one) => one === 'research')).toHaveLength(1);
      } finally {
        ws.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });

  it('工作区级压过用户级——某个项目要一份特制的，不必去改全局那份', async () => {
    const home = await tempHome();
    await plantUserSkill(home, 'research', '全局那份');
    const runtime = createProcessContext({ home });
    try {
      const ws = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
      try {
        await plantWorkspaceSkill(ws.scope.paths.skills, 'research', '这个项目特制的');

        expect(await ws.skills.load('research')).toBe('这个项目特制的');
      } finally {
        ws.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });

  it('包自带的仍然在——三层都没有同名时它兜底', async () => {
    const home = await tempHome();
    const runtime = createProcessContext({ home });
    try {
      const ws = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
      try {
        expect(await ws.skills.list()).toContain('reviewing');
      } finally {
        ws.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });
});

describe('用户级专家', () => {
  it('装在 ~/.topos/experts 里的，任何工作区都看得见', async () => {
    const home = await tempHome();
    await mkdir(path.join(home, 'experts'), { recursive: true });
    await writeFile(
      path.join(home, 'experts', '我的专家.json'),
      JSON.stringify({ name: '我的专家', description: '用户级专家。', tools: ['Read'] }),
      'utf8',
    );
    const runtime = createProcessContext({ home });
    try {
      const ws = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
      try {
        expect(await ws.experts.list()).toContain('我的专家');
        // 包自带的那批不该因此消失。
        expect(await ws.experts.list()).toContain('researcher');
      } finally {
        ws.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });
});
