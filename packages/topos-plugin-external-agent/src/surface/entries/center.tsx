/** 「Agent 运行时」页面（route 槽，design §23.15 裁定 ③）：本机运行时的档案、检查与配置。 */
import { useMemo } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { createExternalAgentPort } from '../data/port.js';
import type { ExternalAgentCatalog } from '../model/types.js';
import { ExternalAgentCenter } from '../ui/ExternalAgentCenter.js';
import styles from '../ui/external-agent.module.css';

export function RuntimesPage(props: {
  readonly client: PluginSurfaceClient;
  readonly initialCatalog?: Promise<ExternalAgentCatalog> | undefined;
}) {
  const port = useMemo(() => createExternalAgentPort(props.client), [props.client]);
  return (
    <main className={styles.runtimePage} data-external-runtimes-page="true">
      <ExternalAgentCenter port={port} initialCatalog={props.initialCatalog} />
    </main>
  );
}

document.documentElement.dataset['surfacePage'] = 'true';
