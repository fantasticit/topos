import { describe, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { createSkillSurfaceService } from '@/surface/skill-surface-service.js';

function clientOf(replies: Readonly<Record<string, unknown>> = {}) {
  const call = vi.fn<
    (method: string, params?: Readonly<Record<string, unknown>>) => Promise<unknown>
  >(async (method) => replies[method]);
  const callControl = vi.fn<
    (method: string, params?: Readonly<Record<string, unknown>>) => Promise<unknown>
  >(async (method) => replies[method]);
  return {
    client: {
      call,
      callControl,
      subscribe: vi.fn(() => () => undefined),
      report: vi.fn(async () => undefined),
      onInstances: vi.fn(() => () => undefined),
      close: vi.fn(),
    } satisfies PluginSurfaceClient,
    call,
    callControl,
  };
}

describe('skill surface service', () => {
  it('所有技能管理调用都显式携带工作区', async () => {
    const fixture = clientOf({
      'skill.list': [{ name: 'research' }],
      'skill.read': { name: 'research', body: '# Research' },
      'skill.write': { name: 'research' },
      'skill.remove': { name: 'research', removed: true },
    });
    const service = createSkillSurfaceService(fixture.client);

    await expect(service.list('ws-1')).resolves.toEqual([{ name: 'research' }]);
    await expect(service.read('ws-1', 'research')).resolves.toBe('# Research');
    await service.write('ws-1', 'research', '# Updated');
    await service.remove('ws-1', 'research');

    expect(fixture.callControl.mock.calls).toEqual([
      ['skill.list', { workspaceId: 'ws-1' }],
      ['skill.read', { workspaceId: 'ws-1', name: 'research' }],
      ['skill.write', { workspaceId: 'ws-1', name: 'research', body: '# Updated' }],
      ['skill.remove', { workspaceId: 'ws-1', name: 'research' }],
    ]);
  });

  it('启用状态的读写同样显式携带工作区，状态回话容错为数组与布尔', async () => {
    const fixture = clientOf({
      'skill.set-enabled': { name: 'research', enabled: false },
      'skill.state': { disabled: ['research', 3], error: true },
    });
    const service = createSkillSurfaceService(fixture.client);

    await service.setEnabled('ws-1', 'research', false);
    await expect(service.state('ws-1')).resolves.toEqual({ disabled: ['research'], error: true });

    expect(fixture.callControl.mock.calls[0]).toEqual([
      'skill.set-enabled',
      { workspaceId: 'ws-1', name: 'research', enabled: false },
    ]);
    const empty = createSkillSurfaceService(clientOf({}).client);
    await expect(empty.state('ws-1')).resolves.toEqual({ disabled: [], error: false });
  });

  it('通过通用新对话能力预置规范化技能引用', async () => {
    const fixture = clientOf();
    await createSkillSurfaceService(fixture.client).use('research');
    expect(fixture.call).toHaveBeenCalledWith('conversation.create', {
      prompt: '@skill{research}',
    });
  });

  it('上传压缩包内容并验证安装回话形状', async () => {
    const fixture = clientOf({ 'skill.install-archive': { installed: ['research'] } });
    const file = {
      name: 'research.zip',
      arrayBuffer: async () => Uint8Array.from([65, 66, 67]).buffer,
    } as File;

    await expect(
      createSkillSurfaceService(fixture.client).installArchive(file, true),
    ).resolves.toEqual(['research']);
    expect(fixture.callControl).toHaveBeenCalledWith('skill.install-archive', {
      name: 'research.zip',
      bytes: 'QUJD',
      force: true,
    });

    const malformed = clientOf({ 'skill.install-archive': { ok: true } });
    await expect(
      createSkillSurfaceService(malformed.client).installArchive(file, false),
    ).rejects.toThrow('未返回已安装的技能列表');
  });
});
