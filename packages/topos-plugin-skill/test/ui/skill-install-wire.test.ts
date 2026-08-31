/**
 * **界面 → 宿主：装一份技能这条线接上了没有。**
 *
 * Wire 阶段的用例：有实现、有单测、全仓零调用者这件事在本仓库真出现过。
 * 这里守的是「发出去的是哪个方法、带的是什么」，以及**失败的消息一路原样传到上层**
 * ——`installSkills` 抛的那些话是专门写给用户看的，中途被吞掉或换掉就等于没有。
 */
import { describe, expect, it } from 'vitest';

import { createSkillController, owner } from '@/ui/skill-controller.js';

function hostWith(reply: unknown) {
  const calls: { method: string; params?: Readonly<Record<string, unknown>> | undefined }[] = [];
  return {
    calls,
    async call(method: string, params?: Readonly<Record<string, unknown>>) {
      calls.push({ method, params });
      return method.endsWith('.list') ? [] : reply;
    },
  };
}

describe('压缩包那一路', () => {
  it('发的是插件归属的 install，带文件名、base64 与 force', async () => {
    const host = hostWith({ installed: ['charts'] });
    const names = await createSkillController(host, 'w1').install({
      kind: 'archive',
      fileName: 'charts.tar.gz',
      base64Bytes: 'YWJj',
      force: false,
    });
    expect([...names]).toEqual(['charts']);
    expect(host.calls).toEqual([
      {
        method: `${owner}.install`,
        params: { name: 'charts.tar.gz', bytes: 'YWJj', force: false },
      },
      { method: `${owner}.list`, params: { workspaceId: 'w1' } },
    ]);
  });

  it('要覆盖时 force 才为真', async () => {
    const host = hostWith({ installed: ['charts'] });
    await createSkillController(host, 'w1').install({
      kind: 'archive',
      fileName: 'charts.tar.gz',
      base64Bytes: 'YWJj',
      force: true,
    });
    expect(host.calls[0]?.params?.force).toBe(true);
  });
});

describe('目录那一路', () => {
  it('发的是插件归属的 install-dir，带的是路径不是字节', async () => {
    const host = hostWith({ installed: ['mapping'] });
    const names = await createSkillController(host, 'w1').install({
      kind: 'path',
      source: '/Users/me/技能',
      force: false,
    });
    expect([...names]).toEqual(['mapping']);
    expect(host.calls).toEqual([
      { method: `${owner}.install-dir`, params: { source: '/Users/me/技能', force: false } },
      { method: `${owner}.list`, params: { workspaceId: 'w1' } },
    ]);
  });
});

describe('失败不被吞掉', () => {
  it('宿主抛出来的那句话一路传到调用方', async () => {
    const host = hostWith(undefined);
    Object.assign(host, {
      call: async () => {
        throw new Error('已经装过 charts 了。要换成这一份得显式覆盖。');
      },
    });
    await expect(
      createSkillController(host, 'w1').install({
        kind: 'archive',
        fileName: 'charts.zip',
        base64Bytes: 'YWJj',
        force: false,
      }),
    ).rejects.toThrow('已经装过 charts 了。要换成这一份得显式覆盖。');
  });

  it('回的形状不认得时也要失败，不能假装装上了零个技能', async () => {
    const host = hostWith({ 意外: true });
    await expect(
      createSkillController(host, 'w1').install({
        kind: 'archive',
        fileName: 'charts.zip',
        base64Bytes: 'YWJj',
        force: false,
      }),
    ).rejects.toThrow();
  });
});

describe('绑好工作区的那一层也接上了', () => {
  it('插件控制器绑定工作区，两种来路各走各的方法', async () => {
    const host = hostWith({ installed: ['charts'] });
    const actions = createSkillController(host, 'w1');
    await actions.install({
      kind: 'archive',
      fileName: 'charts.zip',
      base64Bytes: 'YWJj',
      force: false,
    });
    await actions.install({ kind: 'path', source: '/tmp/技能', force: true });
    expect(host.calls.map((one) => one.method)).toEqual([
      `${owner}.install`,
      `${owner}.list`,
      `${owner}.install-dir`,
      `${owner}.list`,
    ]);
  });
});
