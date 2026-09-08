import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LarkSetup, safeLarkUrl } from '@/setup.js';
import { runLark } from '@/process.js';
import { ensureLark } from '@/install.js';
import { larkIdentity, openLarkClient } from '@/client.js';
vi.mock('@/process.js', () => ({ runLark: vi.fn() }));
vi.mock('@/install.js', () => ({ ensureLark: vi.fn() }));
vi.mock('@/client.js', async (original) => ({
  ...(await original<object>()),
  larkIdentity: vi.fn(),
  openLarkClient: vi.fn(),
}));
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'topos-lark-setup-'));
  vi.mocked(ensureLark).mockResolvedValue('/managed/lark-cli');
  vi.mocked(runLark).mockResolvedValue('{}');
  vi.mocked(larkIdentity).mockResolvedValue({
    id: 'app/user',
    name: '账号',
    scopes: ['drive:read'],
  });
  vi.mocked(openLarkClient).mockResolvedValue({
    instructions: undefined,
    protocolVersion: undefined,
    listTools: async () => [],
    callTool: vi.fn(),
    close: vi.fn(async () => undefined),
  });
});
afterEach(async () => {
  vi.resetAllMocks();
  await rm(root, { recursive: true, force: true });
});
it('安装、创建、登录和检测完成后才保存独立业务实例', async () => {
  const save = vi.fn(async () => undefined);
  const setup = new LarkSetup(root, save);
  const start = await setup.start();
  await vi.waitFor(() => expect(setup.status()?.phase).toBe('ready'));
  expect(vi.mocked(runLark).mock.calls.map(([args]) => args.slice(0, 2))).toEqual([
    ['config', 'init'],
    ['auth', 'login'],
  ]);
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      command: 'topos-managed:feishu-cli',
      env: expect.objectContaining({
        TOPOS_LARK_PROFILE: { operation: 'replace', value: { source: 'literal', value: start.id } },
      }),
    }),
    expect.any(AbortSignal),
    expect.any(Function),
  );
  expect(JSON.stringify(setup.status())).not.toContain('app/user');
});
it('取消时中止进程，迟到授权不能保存或启用', async () => {
  let finish!: () => void;
  vi.mocked(runLark).mockImplementationOnce(async (_args, options) => {
    options.onOutput?.('https://open.feishu.cn/page/cli?user_code=public-code\n');
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    return '{}';
  });
  const save = vi.fn(async () => undefined);
  const setup = new LarkSetup(root, save);
  const start = await setup.start();
  await vi.waitFor(() => expect(setup.status()?.url).toBeDefined());
  const cancelled = setup.cancel(start.id);
  expect(vi.mocked(runLark).mock.calls[0]![1].signal?.aborted).toBe(true);
  finish();
  await cancelled;
  expect(setup.status()?.phase).toBe('cancelled');
  expect(save).not.toHaveBeenCalled();
});
it('已授权但检测失败仍不可用', async () => {
  vi.mocked(openLarkClient).mockRejectedValueOnce(new Error('检测失败'));
  const save = vi.fn(async () => undefined);
  const setup = new LarkSetup(root, save);
  await setup.start();
  await vi.waitFor(() => expect(setup.status()?.phase).toBe('failed'));
  expect(save).not.toHaveBeenCalled();
});
it('只接受官方 HTTPS 授权地址', () => {
  expect(safeLarkUrl('https://open.feishu.cn/page/cli?user_code=code')).toBeDefined();
  expect(safeLarkUrl('http://open.feishu.cn/page/cli')).toBeUndefined();
  expect(safeLarkUrl('https://localhost/page/cli')).toBeUndefined();
  expect(safeLarkUrl('https://open.feishu.cn@localhost/page/cli')).toBeUndefined();
});

it('等待配置提交锁时仍能取消，不能提前进入不可取消阶段', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let saved = false;
  const save = vi.fn(async (_draft, signal: AbortSignal, commit: () => void) => {
    await gate;
    signal.throwIfAborted();
    commit();
    saved = true;
  });
  const setup = new LarkSetup(root, save);
  const start = await setup.start();
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  const cancelled = setup.cancel(start.id);
  expect(save.mock.calls[0]![1].aborted).toBe(true);
  release();
  await cancelled;
  expect(saved).toBe(false);
  expect(setup.status()?.phase).toBe('cancelled');
});

it('配置进入提交阶段后关闭宿主不能删除已引用的新账号', async () => {
  let release!: () => void;
  let signal!: AbortSignal;
  const save = vi.fn(async (_draft, active: AbortSignal, commit: () => void) => {
    signal = active;
    commit();
    await new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  const setup = new LarkSetup(root, save);
  await setup.start();
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  setup.stop();
  release();
  expect(signal.aborted).toBe(false);
  await vi.waitFor(() => expect(setup.status()?.phase).toBe('ready'));
});
