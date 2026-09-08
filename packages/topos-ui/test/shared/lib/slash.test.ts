import { expect, it } from 'vitest';
import { buildPayload } from '@/shared/lib/slash.js';

it('提交保留外部目录、正文及原生权限参数，不因执行者地址扩大原生权限', () => {
  const input = {
    workspaceId: 'space',
    sandboxMode: 'read-only' as const,
    text: '@agent{one} 检查',
    externalProject: 'D:/Project A',
  };
  expect(buildPayload(input)).toEqual(input);
  expect(buildPayload({ ...input, sandboxMode: 'invalid' as typeof input.sandboxMode })).toEqual(
    input,
  );
});
