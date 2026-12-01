import { expect, it } from 'vitest';
import { permissionFrameRequest } from '@/permission-frame.js';

it.each(['delete.bulk', 'path.outside'] as const)(
  '转发 %s 风险时保留完整命令，不透传宿主私有字段',
  (kind) => {
    const request = {
      type: 'permission' as const,
      command: 'Remove-Item item',
      violation:
        kind === 'delete.bulk'
          ? { kind, paths: ['D:/project/item'], count: 1 }
          : {
              kind,
              path: 'D:/outside/item',
              workspaceRoot: 'D:/project',
              access: 'write' as const,
            },
      hostSecret: 'private',
    };
    const frame = permissionFrameRequest(request);
    expect(frame.command).toBe(request.command);
    expect(frame.violation).toEqual(request.violation);
    expect(frame).not.toHaveProperty('hostSecret');
  },
);

it('执行方身份原样进帧；主循环发起的请求没有这一格', () => {
  const violation = { kind: 'network.egress' as const, host: 'localhost' };
  const requester = { name: '示例执行方甲', product: 'seed-a', pluginId: '@fixture/a' };

  expect(permissionFrameRequest({ type: 'permission', violation, requester }).requester).toEqual(
    requester,
  );
  expect(permissionFrameRequest({ type: 'permission', violation })).not.toHaveProperty('requester');
});

it('请求类别原样进帧；没有类别的请求没有这一格', () => {
  const violation = { kind: 'network.egress' as const, host: 'localhost' };

  expect(
    permissionFrameRequest({ type: 'permission', violation, category: 'network' }).category,
  ).toBe('network');
  expect(permissionFrameRequest({ type: 'permission', violation })).not.toHaveProperty('category');
});
