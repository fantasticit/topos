import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { MeetingSetup, safeMeetingUrl } from '@/connectors/tencent-meeting/setup.js';
import { ensureMeeting } from '@/connectors/tencent-meeting/install.js';
import { runMeeting } from '@/connectors/tencent-meeting/process.js';
vi.mock('@/connectors/tencent-meeting/install.js', () => ({
  ensureMeeting: vi.fn(),
  installedMeeting: () => '/tmp/tmeet',
}));
vi.mock('@/connectors/tencent-meeting/process.js', () => ({ runMeeting: vi.fn() }));

it('取消安装中的授权后，迟到结果不触发登录或保存', async () => {
  const root = await mkdtemp(join(tmpdir(), 'topos-meeting-setup-'));
  let finish!: (value: string) => void;
  vi.mocked(ensureMeeting).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const save = vi.fn();
  const setup = new MeetingSetup(root, save);
  try {
    const state = await setup.start();
    const cancelled = setup.cancel(state.id);
    finish('/tmp/tmeet');
    await cancelled;
    expect(setup.status()?.phase).toBe('cancelled');
    expect(save).not.toHaveBeenCalled();
    expect(runMeeting).not.toHaveBeenCalled();
    expect(
      safeMeetingUrl(
        'https://meeting.tencent.com/marketplace/tencentmeeting-cli-auth.html?code=public',
      ),
    ).toContain('meeting.tencent.com');
    expect(
      safeMeetingUrl(
        'https://meeting.tencent.com.evil.test/marketplace/tencentmeeting-cli-auth.html?code=x',
      ),
    ).toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
