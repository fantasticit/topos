import { describe, expect, it } from 'vitest';
import { checkExternalProfile } from '@/check.js';
import { fakeProcess } from '@test/fake-process.js';

describe('外部 Agent 可用性', () => {
  it('程序不存在时仅返回检测状态，不破坏宿主启动', async () => {
    const supervisor = fakeProcess(() => {});
    supervisor.launch = async () => {
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    };
    const result = await checkExternalProfile(
      {
        id: 'claude',
        name: 'Claude Code',
        provider: 'claude',
        enabled: true,
        command: 'missing',
      },
      supervisor,
      {},
      process.cwd(),
    );
    expect(result.state).toBe('not-installed');
  });
});

it('Gemini版本和必需参数可用不等于已登录，运行失败与缺失分开', async () => {
  const profile = {
    id: 'gemini',
    name: 'Gemini CLI',
    provider: 'gemini' as const,
    enabled: true,
    command: 'gemini',
  };
  const supervisor = fakeProcess(() => {});
  supervisor.launch = async (options) => {
    options.stdout(
      new TextEncoder().encode(
        options.args[0] === '--version'
          ? '0.59.0'
          : '--output-format --resume --approval-mode --skip-trust',
      ),
    );
    return {
      exited: Promise.resolve({ code: 0 }),
      write: async () => {},
      end() {},
      stop: async () => {},
    };
  };
  expect((await checkExternalProfile(profile, supervisor, {}, process.cwd())).state).toBe(
    'auth-unknown',
  );
  supervisor.launch = async () => {
    throw new Error('Node version is incompatible');
  };
  expect((await checkExternalProfile(profile, supervisor, {}, process.cwd())).state).toBe(
    'incompatible',
  );
});
