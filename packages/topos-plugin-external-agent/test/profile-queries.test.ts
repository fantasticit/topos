import { describe, expect, it, vi } from 'vitest';

import { createExternalProfileQueries, type AgentProfile } from '@/index.js';
import { fakeProcess } from '@test/fake-process.js';

const profile: AgentProfile = {
  id: 'ag',
  name: 'Antigravity',
  provider: 'antigravity',
  command: 'agy',
  enabled: true,
};

function supervisorOf() {
  const supervisor = fakeProcess(() => undefined);
  supervisor.launch = async (options) => {
    options.stdout(
      Buffer.from(
        options.args[0] === '--version'
          ? '1.2.3'
          : '--input-format --output-format --conversation --dangerously-skip-permissions --add-dir --model --effort',
      ),
    );
    return {
      exited: Promise.resolve({ code: 0 }),
      write: async () => undefined,
      end() {},
      stop: async () => undefined,
    };
  };
  return supervisor;
}

describe('外部 Agent 档案查询器', () => {
  it('列表统一附上实时可用性，但不写检查记录', async () => {
    const record = vi.fn();
    const queries = createExternalProfileQueries({
      profiles: async () => [profile],
      supervisor: supervisorOf(),
      environment: {},
      cwd: process.cwd(),
      record,
    });

    await expect(queries.list()).resolves.toMatchObject([
      { id: 'ag', availability: { profileId: 'ag', state: 'auth-unknown', version: '1.2.3' } },
    ]);
    expect(record).not.toHaveBeenCalled();
  });

  it('单项检查把观测交给调用方提供的记录口，并返回记录后的结果', async () => {
    const record = vi.fn(async (availability) => ({ ...availability, successfulAt: 42 }));
    const queries = createExternalProfileQueries({
      profiles: async () => [profile],
      supervisor: supervisorOf(),
      environment: {},
      cwd: process.cwd(),
      record,
    });

    await expect(queries.check('ag')).resolves.toMatchObject({ profileId: 'ag', successfulAt: 42 });
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ profileId: 'ag' }), profile);
  });

  it('档案不存在时不启动进程', async () => {
    const supervisor = supervisorOf();
    const launch = vi.spyOn(supervisor, 'launch');
    const queries = createExternalProfileQueries({
      profiles: async () => [],
      supervisor,
      environment: {},
      cwd: process.cwd(),
    });

    await expect(queries.check('missing')).rejects.toThrow('找不到指定的 Agent 运行时档案');
    expect(launch).not.toHaveBeenCalled();
  });
});
