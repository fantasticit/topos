/** 「Agent 运行时」页面（route 槽，design §23.15 裁定 ③）：本机运行时的档案、检查与配置。 */
import { useMemo } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { createExternalAgentPort } from '../data/port.js';
import { ExternalAgentCenter } from '../ui/ExternalAgentCenter.js';

export function RuntimesPage(props: { readonly client: PluginSurfaceClient }) {
  const port = useMemo(() => createExternalAgentPort(props.client), [props.client]);
  return (
    <main
      data-external-runtimes-page="true"
      style={{ padding: 'var(--space-page-block) var(--space-page-inline)' }}
    >
      <ExternalAgentCenter port={port} />
    </main>
  );
}

document.documentElement.dataset['surfacePage'] = 'true';
