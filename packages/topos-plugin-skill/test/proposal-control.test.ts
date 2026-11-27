import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { createProcessContext } from '@topos/core';
import { handleSkillControl } from '@/control.js';
const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
async function fixture() {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-proposal-'));
  homes.push(home);
  const runtime = createProcessContext({ home });
  const context = { home, runtime, userId: 'local' };
  const call = (method: string, params: Record<string, unknown>) =>
    handleSkillControl(context, method, params);
  return { runtime, call };
}
describe('技能提案公开事务', () => {
  it('只应用审阅过的文件集合，同一请求返回同一回执', async () => {
    const f = await fixture();
    const files = [
      { path: 'SKILL.md', body: '---\nname: local-note\ndescription: 本机资料\n---\n正文' },
    ];
    const review = (await f.call('skill.proposal.preview', { name: 'local-note', files })) as {
      reviewToken: string;
      proposalDigest: string;
    };
    await expect(
      f.call('skill.proposal.apply', {
        ...review,
        files: [...files, { path: 'extra.md', body: '未审阅' }],
        requestId: 'a',
      }),
    ).rejects.toMatchObject({ code: 'PROPOSAL_CHANGED' });
    const receipt = await f.call('skill.proposal.apply', { ...review, files, requestId: 'a' });
    expect(await f.call('skill.proposal.apply', { ...review, files, requestId: 'a' })).toEqual(
      receipt,
    );
    expect(
      await readFile(
        path.join(f.runtime.layout.user('local').dataDir('skills'), 'local-note', 'SKILL.md'),
        'utf8',
      ),
    ).toBe(files[0]!.body);
  });
  it('审阅后目标改变不覆盖用户数据', async () => {
    const f = await fixture();
    const files = [
      { path: 'SKILL.md', body: '---\nname: local-note\ndescription: 本机资料\n---\n正文' },
    ];
    const first = (await f.call('skill.proposal.preview', { name: 'local-note', files })) as Record<
      string,
      unknown
    >;
    await f.call('skill.proposal.apply', { ...first, files, requestId: 'a' });
    const review = (await f.call('skill.proposal.preview', {
      name: 'local-note',
      files: [{ ...files[0], body: '新版本' }],
    })) as Record<string, unknown>;
    const target = path.join(
      f.runtime.layout.user('local').dataDir('skills'),
      'local-note',
      'SKILL.md',
    );
    await writeFile(target, '用户修改');
    await expect(
      f.call('skill.proposal.apply', {
        ...review,
        files: [{ path: 'SKILL.md', body: '新版本' }],
        requestId: 'b',
      }),
    ).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    expect(await readFile(target, 'utf8')).toBe('用户修改');
  });
});
