import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';

import {
  exportDiagnostics,
  loadDiagnosticsTargets,
  revealDiagnostics,
} from './data/diagnostics-commands.js';
import { paintSurfaceScheme, surfaceSchemeOf } from '../appearance.js';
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

export async function mountAutomationDiagnosticsSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
): Promise<() => void> {
  const root = createRoot(element, surfaceRootOptions());
  const ownsClient = providedClient === undefined;
  const client =
    providedClient ??
    (await connectPluginSurface('automation-diagnostics', { waitForThemeCommit: true }));
  const scheme = await surfaceSchemeOf(client);
  if (ownsClient) {
    paintSurfaceScheme(document.documentElement, scheme);
  }
  root.render(
    <SurfaceConfigProvider locale={zhCN} scheme={scheme}>
      <AutomationDiagnostics client={client} />
    </SurfaceConfigProvider>,
  );
  return () => {
    root.unmount();
    if (ownsClient) {
      client.close();
    }
  };
}

const element = document.querySelector<HTMLElement>(
  '[data-plugin-standalone="automation-diagnostics"]',
);
if (element !== null) {
  void mountAutomationDiagnosticsSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '诊断工具暂时无法打开。请检查插件状态后重试。';
  });
}
