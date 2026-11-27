import { assertSafePathSegment, userDataDocKey } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import {
  scopedDocuments,
  type PluginControlContext,
  type PluginLifecycleContribution,
  type PluginUserRuntimeAccess,
  PLUGIN_USER_RUNTIME_CAPABILITY,
} from '@topos/plugin-node-api';
import { recoverProposal, type ProposalJournal } from './proposal-transaction.js';
export async function recoverProposals(context: PluginControlContext): Promise<void> {
  const store = scopedDocuments<ProposalJournal>(context, 'skill-proposals');
  const runtime = context.runtime!;
  const userId = context.userId!;
  for (const { id, document } of await store.list()) {
    if (!id.startsWith('journal-') || document.value.state !== 'prepared') {
      continue;
    }
    const value = document.value;
    assertSafePathSegment(value.name, 'skill');
    assertSafePathSegment(value.token, 'review');
    if (value.name.startsWith('.') || !/^[a-f0-9]{64}$/u.test(value.after)) {
      throw new ControlError('STATE_CORRUPT', '技能恢复记录无效，请保留文件并恢复备份。');
    }
    const exclusive = runtime.docs.runExclusive;
    if (exclusive === undefined) {
      throw new ControlError('LOCK_UNAVAILABLE', '技能恢复需要安全文件锁，请检查存储配置。');
    }
    await exclusive(
      userDataDocKey(userId, 'skill-proposals', `locks/${value.name}.json`),
      async () => {
        const latest = await store.read(id);
        if (latest?.value.state !== 'prepared') {
          return;
        }
        const state = await recoverProposal(
          runtime.layout.user(userId).dataDir('skills'),
          latest.value,
          runtime.layout.user(userId).dataDir('skill-proposals'),
        );
        await store.write(id, latest.revision, { ...latest.value, state });
      },
    );
  }
}
export const proposalRecovery: PluginLifecycleContribution = {
  async openUser(context) {
    const access = context.platform.capability<PluginUserRuntimeAccess>(
      PLUGIN_USER_RUNTIME_CAPABILITY,
    );
    if (access !== undefined) {
      const { runtime, userId } = access.open();
      await recoverProposals({ home: runtime.home, runtime, userId, userScope: context.scope });
    }
    return { close() {} };
  },
};
