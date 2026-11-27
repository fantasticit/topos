import { expect, it } from 'vitest';
import { withLocalHost } from '@/../test/local-host-fixture.js';
import { provisionModel } from '@/../test/support.js';
import { modelRecordConfigFor } from '@/model-source-snapshot.js';
import { readModelDoc, mutateModelDoc } from '@/model-doc.js';

it('运行记录采用准入来源快照，出队前改名不重写该事实；普通选择仍读取真实当前来源', async () => {
  await withLocalHost(async (host) => {
    await provisionModel(host);
    const doc = await readModelDoc(host.process.docs);
    const profile = doc.profiles[0]!;
    const channel = doc.channels.find((one) => one.id === profile.channelId)!;
    const admitted = { sourceKey: channel.id, sourceTitle: channel.displayName };
    await mutateModelDoc(host.process.docs, (current) => ({
      doc: {
        ...current,
        channels: current.channels.map((one) => ({ ...one, displayName: 'renamed-source' })),
      },
      result: undefined,
    }));
    expect((await modelRecordConfigFor(host.process.docs, profile, admitted)).modelSource).toEqual(
      admitted,
    );
    expect((await modelRecordConfigFor(host.process.docs, profile)).modelSource?.sourceTitle).toBe(
      'renamed-source',
    );
  });
});
