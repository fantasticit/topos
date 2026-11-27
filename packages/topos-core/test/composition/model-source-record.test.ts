import { expect, it } from 'vitest';
import { makeAgentFixture } from '@/../test/integration/support/agent-fixture';
import { textStep } from '@/../test/loop/support';

it('实际运行把来源快照持久化，后续配置改变不改写记录', async () => {
  const fixture = await makeAgentFixture({ attempts: [textStep('完成')] });
  try {
    const source = { sourceKey: 'source-a', sourceTitle: '来源甲' };
    const agent = fixture.agent({ modelName: 'model-a', bashTool: false, modelSource: source });
    await agent.start({ input: [{ type: 'user.message', text: '开始' }] });
    source.sourceTitle = '来源乙';
    const model = (await fixture.session.log.records()).find(
      ({ value }) => value.type === 'run.model',
    )?.value;
    expect(model).toMatchObject({ source: { sourceKey: 'source-a', sourceTitle: '来源甲' } });
  } finally {
    await fixture.cleanup();
  }
});
