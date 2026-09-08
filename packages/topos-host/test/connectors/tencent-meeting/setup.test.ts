import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi, beforeEach } from 'vitest';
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

beforeEach(() => vi.resetAllMocks());

it('按完整输出行公布官方授权链接，提交后取消等待落盘完成', async () => {
  const root = await mkdtemp(join(tmpdir(), 'topos-meeting-commit-'));
  vi.mocked(ensureMeeting).mockResolvedValue('/tmp/tmeet');
  let finishLogin!: () => void;
  let finishSave!: () => void;
  const run = vi.mocked(runMeeting).mockImplementation(async (args, options) => {
    if (args[1] === 'login') {
      options.onOutput?.('authorize url: https://meeting.tencent.com/marketplace/');
      options.onOutput?.('tencentmeeting-cli-auth.html?code=public\n');
      await new Promise<void>((resolve) => {
        finishLogin = resolve;
      });
      return '';
    }
    return args[1] === 'status'
      ? 'Logged in\n  OpenId: user-1\n  UserName: Tester\n  RefreshToken: valid (expires later)\n'
      : '{}';
  });
  const save = vi.fn<ConstructorParameters<typeof MeetingSetup>[1]>(
    async (_draft, signal, commit) => {
      commit();
      await new Promise<void>((resolve) => {
        finishSave = resolve;
      });
      signal.throwIfAborted();
    },
  );
  const setup = new MeetingSetup(root, save);
  try {
    const state = await setup.start();
    await vi.waitFor(() =>
      expect(setup.status()?.url).toBe(
        'https://meeting.tencent.com/marketplace/tencentmeeting-cli-auth.html?code=public',
      ),
    );
    expect(run).toHaveBeenCalledTimes(1);
    finishLogin();
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    const cancel = setup.cancel(state.id);
    finishSave();
    await cancel;
    expect(setup.status()).toMatchObject({ phase: 'ready', account: 'Tester' });
    expect(save.mock.calls[0]?.[0]).toMatchObject({ enabled: false, toolApproval: 'ask' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('安装失败保持未保存状态并清理尝试目录，之后可以重新尝试', async () => {
  const root = await mkdtemp(join(tmpdir(), 'topos-meeting-failure-'));
  vi.mocked(ensureMeeting).mockRejectedValue(new Error('install failure'));
  const save = vi.fn();
  const setup = new MeetingSetup(root, save);
  try {
    await setup.start();
    await vi.waitFor(() => expect(setup.status()?.phase).toBe('failed'));
    const second = await setup.start();
    await vi.waitFor(() => expect(setup.status()?.phase).toBe('failed'));
    await setup.cancel(second.id);
    expect(await readdir(root)).toEqual([]);
    expect(save).not.toHaveBeenCalled();
    expect(safeMeetingUrl('invalid url')).toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
