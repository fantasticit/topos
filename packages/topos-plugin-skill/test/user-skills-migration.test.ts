/**
 * 用户级技能目录：从上一代的 `<home>/skills` 搬进平台 dataDir 的整条链路。
 * 搬家规则本身（并存、失败重试、空目录……）在 `user-skills-legacy-migration.test.ts`；这里守的是
 * 「各个入口真的触发了它」以及「新落点真的在平台 dataDir」。
 */
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createAgentHomeLayout, createProcessContext, openWorkspaceContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { workspaceSkillSource } from '@/runtime.js';
import { createUserSkills, userSkillsDirOf, userSkillsLocation } from '@/user-skills.js';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-user-skills-migration-'));
  dirs.push(made);
  return made;
}

function plant(root: string, name: string, body: string): void {
  fs.mkdirSync(path.join(root, name), { recursive: true });
  fs.writeFileSync(path.join(root, name, 'SKILL.md'), body);
}

describe('用户级技能目录的落点', () => {
  it('新落点是平台布局给出的用户层 dataDir，旧落点是家目录根下的 skills', async () => {
    const home = await tempHome();
    const layout = createAgentHomeLayout(home);

    const location = userSkillsLocation({ home }, 'u1');

    expect(location.dir).toBe(layout.user('u1').dataDir('skills'));
    expect(location.legacyDir).toBe(path.join(layout.root, 'skills'));
  });

  it('没带用户标识时落在缺省用户名下', async () => {
    const home = await tempHome();

    expect(userSkillsLocation({ home }, undefined).dir).toBe(
      createAgentHomeLayout(home).user('local').dataDir('skills'),
    );
  });
});

describe('旧目录里的技能在首次访问时搬进来', () => {
  it('列出与读取之前先搬家：旧技能照常可见，且已经住进新落点', async () => {
    const home = await tempHome();
    const legacy = userSkillsLocation({ home }, 'u1').legacyDir;
    plant(legacy, '旧技能', '---\nname: 旧技能\n---\n旧正文');

    const skills = createUserSkills({ home }, 'u1');

    expect(await skills.list()).toEqual(['旧技能']);
    expect(await skills.load('旧技能')).toContain('旧正文');
    const { dir } = userSkillsLocation({ home }, 'u1');
    expect(fs.existsSync(path.join(dir, '旧技能', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(legacy)).toBe(false);
  });

  it('经工作区来源（模型看到的那一份）同样会触发搬家', async () => {
    const home = await tempHome();
    plant(userSkillsLocation({ home }, 'u1').legacyDir, '旧技能', '旧正文');
    const runtime = createProcessContext({ home });
    try {
      const ws = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
      try {
        expect(await workspaceSkillSource(ws).list()).toContain('旧技能');
        expect(
          fs.existsSync(path.join(ws.process.layout.user('u1').dataDir('skills'), '旧技能')),
        ).toBe(true);
      } finally {
        ws.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });

  it('安装入口取目录时也先搬家，且新装的同名技能压过旧的', async () => {
    const home = await tempHome();
    const legacy = userSkillsLocation({ home }, 'u1').legacyDir;
    plant(legacy, 'keep', '旧 keep');
    plant(legacy, 'same', '旧 same');
    const dir = userSkillsLocation({ home }, 'u1').dir;
    plant(dir, 'same', '新 same');

    expect(userSkillsDirOf({ home }, 'u1')).toBe(dir);

    expect(fs.readFileSync(path.join(dir, 'keep', 'SKILL.md'), 'utf8')).toBe('旧 keep');
    expect(fs.readFileSync(path.join(dir, 'same', 'SKILL.md'), 'utf8')).toBe('新 same');
    expect(fs.readFileSync(path.join(legacy, 'same', 'SKILL.md'), 'utf8')).toBe('旧 same');
  });

  it('不同用户各有各的目录：搬走之后另一个用户看不到这些技能', async () => {
    const home = await tempHome();
    plant(userSkillsLocation({ home }, 'u1').legacyDir, 'x', '正文');

    expect(await createUserSkills({ home }, 'u1').list()).toEqual(['x']);
    expect(await createUserSkills({ home }, 'u2').list()).toEqual([]);
  });
});
