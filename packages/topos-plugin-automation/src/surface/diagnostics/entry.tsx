import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';

import {
  exportDiagnostics,
  loadDiagnosticsTargets,
  revealDiagnostics,
} from './data/diagnostics-commands.js';
import { paintSurfaceScheme, surfaceSchemeOf } from './appearance.js';
import { DiagnosticsExportSection } from './ui/DiagnosticsExportSection.js';
import '../standalone.css';

function AutomationDiagnostics(props: { readonly client: PluginSurfaceClient }) {
  return (
    <DiagnosticsExportSection
      onLoadTargets={() => loadDiagnosticsTargets(props.client)}
      onExport={(selection) => exportDiagnostics(props.client, selection)}
      onReveal={() => revealDiagnostics(props.client)}
    />
  );
}

export async function mountAutomationDiagnosticsSurface(element: HTMLElement): Promise<() => void> {
  const root = createRoot(element);
  const client = await connectPluginSurface('automation-diagnostics');
  paintSurfaceScheme(document.documentElement, await surfaceSchemeOf(client));
  root.render(
    <ConfigProvider locale={zhCN}>
      <AutomationDiagnostics client={client} />
    </ConfigProvider>,
  );
  return () => {
    root.unmount();
    client.close();
  };
}

const element = document.querySelector<HTMLElement>('#root');
if (element !== null) {
  void mountAutomationDiagnosticsSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '诊断工具暂时无法打开。请检查插件状态后重试。';
  });
}
