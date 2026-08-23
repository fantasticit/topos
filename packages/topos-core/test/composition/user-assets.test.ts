/**
 * **用户级资产：装在 `<home>/experts/` 里的东西，任何工作区都看得见。**
 *
 * 三层是包自带 → `<home>` 用户级 → 工作区级，越靠近具体场景的越说了算。用户级那一层
 * 是**安装的落点**：它是"这个人有哪些专家"，跟着人走，不跟着某一个工作区走——
 * 装在工作区里的话，换个工作区就得再装一遍，而用户并不认为自己换了个人。
 *
 * 本文件此前还测技能那三层，那一半随 `@topos/plugin-skill` 走了（判据一字未改，
 * 落在那个包的 `user-assets.test.ts`）。留在这里的是专家——`createUserExperts`
 * 是 core 自己的，而它此前**唯一**的用例就在被搬走的那半边里。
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

/** 往 `<home>/experts/<name>.json` 放一份——这正是"装一个专家"之后盘上的样子。 */
async function plantUserExpert(home: string, name: string, description: string): Promise<void> {
  await mkdir(path.join(home, 'experts'), { recursive: true });
  await writeFile(
    path.join(home, 'experts', `${name}.json`),
    JSON.stringify({ name, description, tools: ['Read'] }),
    'utf8',
  );
}

describe('用户级专家', () => {
  it('装在 <home>/experts 里的，任何工作区都看得见', async () => {
    const home = await tempHome();
    await plantUserExpert(home, '我的专家', '用户级专家。');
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
      // 换一个工作区仍然看得见——专家跟着人走，不跟着工作区走。
      const other = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w2' });
      try {
        expect(await other.experts.list()).toContain('我的专家');
      } finally {
        other.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });

  it('用户级压过包自带的同名——用户改了就该以他改的为准', async () => {
    const home = await tempHome();
    await plantUserExpert(home, 'researcher', '我自己改的那一版。');
    const runtime = createProcessContext({ home });
    try {
      const ws = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
      try {
        expect(await ws.experts.load('researcher')).toContain('我自己改的那一版');
        // 清单里仍只有一个 researcher：三层并集要去重。
        expect((await ws.experts.list()).filter((one) => one === 'researcher')).toHaveLength(1);
      } finally {
        ws.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });
});
