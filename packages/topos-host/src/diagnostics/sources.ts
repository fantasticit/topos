import type { PluginSafeDiagnosticContribution } from '@topos/plugin-node-api';
import type { ToposHost } from '../host.js';

/** 只列声明，不调用probe、收集器或网络。键供协议定位，标题单独供界面显示。 */
export function diagnosticSources(host: ToposHost) {
  return (host.pluginContributions?.list('diagnostic') ?? []).flatMap((record) => {
    const contribution = record.value as PluginSafeDiagnosticContribution | undefined;
    if (contribution?.offline !== true || typeof contribution.collect !== 'function') {
      return [];
    }
    const title =
      contribution.title ?? host.pluginContributions?.manifestOf(record.plugin)?.capability.title;
    return [
      {
        key: `${record.plugin.id}:${record.id}`,
        title: typeof title === 'string' && title.trim() !== '' ? title.slice(0, 200) : '组件诊断',
        offline: true,
      },
    ];
  });
}
