import { describe, expect, it } from 'vitest';
import { readTaskPreferences, saveTaskPreferences } from '@/task-preferences.js';
import { freezeTaskPreferences, readTaskPreferenceSnapshot } from '@/task-preferences-snapshot.js';
import { dispatchControl } from '@/control.js';
import { openWorkspace } from '@test/support.js';
import { withPreferenceHost as withHost } from '@test/preferences-fixture.js';

describe('用户默认与任务冻结', () => {
  it('未通过模型校验的提交不提前冻结默认', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('task-a', 'w1');
      const answer = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'session.submit',
        params: { sessionId: 'task-a', text: '开始' },
      });
      expect('error' in answer).toBe(true);
      expect(await readTaskPreferenceSnapshot(host, 'w1', 'task-a')).toBe(null);
    });
  });
  it('条件保存防止并发覆盖，冻结后新默认不改变旧任务', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const initial = await readTaskPreferences(host);
      const saved = await saveTaskPreferences(host, initial.revision, {
        defaultInstructions: '先核对事实',
        answerLanguage: 'zh-CN',
      });
      const first = await freezeTaskPreferences(host, 'w1', 'task-a');
      await saveTaskPreferences(host, saved.revision, { defaultInstructions: '保留来源' });
      expect(await freezeTaskPreferences(host, 'w1', 'task-a')).toEqual(first);
      expect((await freezeTaskPreferences(host, 'w1', 'task-b')).value.defaultInstructions).toBe(
        '保留来源',
      );
      await expect(saveTaskPreferences(host, 0, {})).rejects.toMatchObject({
        code: 'PREFERENCE_CONFLICT',
      });
    });
  });

  it('有历史无快照的任务不追溯注入，用户数据隔离且损坏不覆盖', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await saveTaskPreferences(host, 0, { defaultInstructions: '新默认' });
      const legacy = await freezeTaskPreferences(host, 'w1', 'legacy', true);
      expect(legacy.value.defaultInstructions).toBe('');
      const docs = host.process.storage.createDocStore(
        host.process.layout.user(host.userId).dataDir('desktop-preferences'),
      );
      await docs.write('task-defaults.json', '{');
      await expect(readTaskPreferences(host)).rejects.toMatchObject({
        code: 'PREFERENCE_UNREADABLE',
      });
      await expect(saveTaskPreferences(host, 0, {})).rejects.toMatchObject({
        code: 'PREFERENCE_UNREADABLE',
      });
      expect(await docs.read('task-defaults.json')).toBe('{');
    });
  });
});
