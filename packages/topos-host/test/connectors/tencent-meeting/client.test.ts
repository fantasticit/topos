import { expect, it, vi } from 'vitest';
import { openMeetingClient } from '@/connectors/tencent-meeting/client.js';
import { runMeeting } from '@/connectors/tencent-meeting/process.js';
vi.mock('@/connectors/tencent-meeting/process.js', () => ({ runMeeting: vi.fn() }));

it('检测账号与远端列表后提供工具，账号变化时阻止会议写入', async () => {
  const run = vi.mocked(runMeeting);
  run
    .mockResolvedValueOnce('Logged in\n  OpenId: user-1\n  RefreshToken: valid (expires later)\n')
    .mockResolvedValueOnce('{"data":{"meeting_info_list":[]}}');
  const client = await openMeetingClient(
    '/tmp/topos-meeting',
    {
      id: 'managed-tencent-meeting',
      name: '腾讯会议',
      enabled: true,
      toolApproval: 'ask',
      transport: 'stdio',
      command: 'topos-managed:tencent-meeting',
      env: {
        TOPOS_MEETING_PROFILE: { source: 'literal', value: '12345678-1234-1234-1234-123456789abc' },
        TOPOS_MEETING_IDENTITY: { source: 'literal', value: 'user-1' },
      },
    },
    { workspaceRoot: '/tmp' },
  );
  expect(run.mock.calls[1]?.[0]).toEqual(['meeting', 'list', '--page-size=1', '--format=json']);
  expect((await client.listTools()).map((one) => one.name)).toContain('meeting_create');
  run.mockResolvedValueOnce('Logged in\n  OpenId: user-2\n  RefreshToken: valid (expires later)\n');
  await expect(
    client.callTool('meeting_cancel', { 'meeting-id': 'm1' }, undefined),
  ).rejects.toThrow();
  expect(run).toHaveBeenCalledTimes(3);
  await client.close();
  await expect(client.callTool('meeting_list', {}, undefined)).rejects.toThrow();
});
