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
