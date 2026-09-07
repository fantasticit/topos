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
