import { describe, expect, it } from 'vitest';
import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { foldStats, mergeStats, type SessionRecords } from '@topos/core/observability';
import { subagentStatistics } from '@/node/statistics';
import { SUBAGENT_BUILTIN_PLUGIN } from '@/builtin-plugin';
function report(
  subagentId: string,
  expert?: string,
  status: 'completed' | 'failed' | 'interrupted' = 'completed',
): SessionRecords[number] {
  return {
    seq: 1,
    value: {
      type: 'subagent.report',
      text: '',
      subagentId,
      status,
      ...(expert === undefined ? {} : { expert }),
    },
  };
}
describe('子代理统计投影', () => {
  it('全部报告记总数，只有明确专家身份才记排行', () => {
    expect(
      subagentStatistics([
        report('a', 'researcher'),
        report('b', 'researcher', 'failed'),
        report('c', undefined, 'interrupted'),
      ]),
    ).toEqual({ experts: { researcher: 2 }, reports: { total: 3 } });
  });
  it('其他事件不制造报告且支持特殊专家标识', () => {
    expect(
      subagentStatistics([
        { seq: 1, value: { type: 'user.message', text: 'hello' } },
        report('a', '__proto__'),
      ]),
    ).toEqual({ experts: { ['__proto__']: 1 }, reports: { total: 1 } });
  });
  it('真实插件注册接入纯折叠及跨会话合并，卸载后不再贡献', async () => {
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, SUBAGENT_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
    const options = { plugins: registrar.diagnostics };
    const first = foldStats([report('a', 'researcher')], options);
    const second = foldStats([report('b', 'reviewer')], options);
    expect(mergeStats(first, second).plugins[SUBAGENT_BUILTIN_PLUGIN.manifest.id]).toEqual({
      experts: { researcher: 1, reviewer: 1 },
      reports: { total: 2 },
    });
    registrar.dispose();
    expect(
      foldStats([report('c', 'reviewer')], { plugins: registrar.diagnostics }).plugins,
    ).toEqual({});
  });
});
