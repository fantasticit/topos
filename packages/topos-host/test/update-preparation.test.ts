import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { registerRestartParticipant } from '@/restart-readiness.js';
import { expect, it } from 'vitest';
import { withLocalHost } from '@/../test/local-host-fixture.js';
import {
  inspectLocalUpdate,
  installLocalUpdateAccess,
  scheduleUpdatePreparation,
  readUpdatePreparation,
  cancelUpdatePreparation,
} from '@/update-preparation.js';

it('哈希检查不是可信安装；只保存可撤销意图，重开后要求重验', async () => {
  await withLocalHost(async (host) => {
    const source = path.join(host.process.home, 'local-package');
    await writeFile(source, '只读候选');
    installLocalUpdateAccess(host, { resolve: async () => source });
    const candidate = await inspectLocalUpdate(host, 'selected');
    expect(candidate.integrity).toBe('checked');
    expect(candidate.authenticity).toBe('unavailable');
    expect(candidate.state).toBe('inspected-blocked');
    const prepared = await scheduleUpdatePreparation(host, {
      candidateId: candidate.candidateId,
      revision: 0,
      schedule: 'when-idle',
    });
    expect(prepared).toMatchObject({ revision: 1, status: 'blocked' });
    await writeFile(source, '制品已修改');
    const state = await readUpdatePreparation(host);
    expect(state.blockers).toContain('reinspection-required');
    await expect(cancelUpdatePreparation(host, { revision: 0 })).rejects.toMatchObject({
      code: 'DRAFT_CONFLICT',
    });
    expect(await cancelUpdatePreparation(host, { revision: 1 })).toMatchObject({
      revision: 2,
      schedule: 'none',
    });
  });
});

it('更新准备消费统一重启参与者，未知状态和草稿不会被当成空闲', async () => {
  await withLocalHost(async (host) => {
    const unknown = await readUpdatePreparation(host);
    expect(unknown.blockers).toContain('client-state-unknown');
    expect(unknown.blockers).toContain('background-state-unknown');
    expect(unknown.blockers).not.toContain('restart-readiness-unavailable');
    const unregister = registerRestartParticipant(host, 'window', async () => ['draft']);
    expect((await readUpdatePreparation(host)).blockers).toContain('draft');
    unregister();
    expect((await readUpdatePreparation(host)).blockers).toContain('client-state-unknown');
  });
});
