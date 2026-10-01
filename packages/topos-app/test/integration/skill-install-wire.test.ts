/**
 * **界面 → 宿主：装一份技能这条线接上了没有。**
 *
 * Wire 阶段的用例：有实现、有单测、全仓零调用者这件事在本仓库真出现过。
 * 这里守的是「发出去的是哪个方法、带的是什么」，以及**失败的消息一路原样传到上层**
 * ——`installSkills` 抛的那些话是专门写给用户看的，中途被吞掉或换掉就等于没有。
 */
import { describe, expect, it } from 'vitest';

import { createHostActions } from '@/app/composition/host-actions.js';
import {
  installSkillArchive,
  installSkillFromFolder,
} from '@/features/skill-catalog/data/catalog-commands.js';

import { createFakeHost } from '../fake-host.js';

function hostWith(reply: unknown): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const original = host.call.bind(host);
  Object.assign(host, {
    call: async (method: string, params?: Record<string, unknown>) => {
      await original(method, params);
      if (method === 'plugin.call' && params?.method === 'skill.list') {
        return [];
      }
      return method === 'plugin.list'
        ? [
            {
              id: 'fixture-skill',
              controls: ['skill.install-archive', 'skill.install-dir', 'skill.list'],
            },
          ]
        : reply;
    },
  });
  return host;
}

describe('压缩包那一路', () => {
  it('按声明发现所有者后经 plugin.call 发送文件名、base64 与 force', async () => {
    const host = hostWith({ installed: ['charts'] });
    const names = await installSkillArchive(host, {
      fileName: 'charts.tar.gz',
      base64Bytes: 'YWJj',
      force: false,
    });
    expect([...names]).toEqual(['charts']);
    expect(host.calls).toEqual([
      { method: 'plugin.list', params: undefined },
      {
        method: 'plugin.call',
        params: {
          pluginId: 'fixture-skill',
          method: 'skill.install-archive',
          params: { name: 'charts.tar.gz', bytes: 'YWJj', force: false },
        },
      },
    ]);
  });

  it('要覆盖时 force 才为真', async () => {
    const host = hostWith({ installed: ['charts'] });
    await installSkillArchive(host, {
      fileName: 'charts.tar.gz',
      base64Bytes: 'YWJj',
      force: true,
    });
    expect((host.calls[1]?.params?.params as Record<string, unknown> | undefined)?.force).toBe(
      true,
    );
  });
});

describe('目录那一路', () => {
  it('经 plugin.call 发送路径而不是字节', async () => {
    const host = hostWith({ installed: ['mapping'] });
    const names = await installSkillFromFolder(host, { source: '/Users/me/技能', force: false });
    expect([...names]).toEqual(['mapping']);
    expect(host.calls).toEqual([
      { method: 'plugin.list', params: undefined },
      {
        method: 'plugin.call',
        params: {
          pluginId: 'fixture-skill',
          method: 'skill.install-dir',
          params: { source: '/Users/me/技能', force: false },
        },
      },
    ]);
  });
});

describe('失败不被吞掉', () => {
  it('宿主抛出来的那句话一路传到调用方', async () => {
    const host = createFakeHost();
    Object.assign(host, {
      call: async (method: string) => {
        if (method === 'plugin.list') {
          return [{ id: 'fixture-skill', controls: ['skill.install-archive'] }];
        }
        throw new Error('已经装过 charts 了。要换成这一份得显式覆盖。');
      },
    });
    await expect(
      installSkillArchive(host, { fileName: 'charts.zip', base64Bytes: 'YWJj', force: false }),
    ).rejects.toThrow('已经装过 charts 了。要换成这一份得显式覆盖。');
  });

  it('回的形状不认得时也要失败，不能假装装上了零个技能', async () => {
    const host = hostWith({ 意外: true });
    await expect(
      installSkillArchive(host, { fileName: 'charts.zip', base64Bytes: 'YWJj', force: false }),
    ).rejects.toThrow();
  });
});

describe('绑好工作区的那一层也接上了', () => {
  it('createHostActions 暴露 installSkill，两种来路各走各的方法', async () => {
    const host = hostWith({ installed: ['charts'] });
    const actions = createHostActions(host, 'w1', () => undefined);
    await actions.installSkill({
      kind: 'archive',
      fileName: 'charts.zip',
      base64Bytes: 'YWJj',
      force: false,
    });
    await actions.installSkill({ kind: 'path', source: '/tmp/技能', force: true });
    expect(
      host.calls.flatMap((one) =>
        one.method === 'plugin.call' && typeof one.params?.method === 'string'
          ? [one.params.method]
          : [],
      ),
    ).toEqual(['skill.install-archive', 'skill.list', 'skill.install-dir', 'skill.list']);
    expect(host.calls.some((one) => one.method.startsWith('skill.'))).toBe(false);
  });
});
