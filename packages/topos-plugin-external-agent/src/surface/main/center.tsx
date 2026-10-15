/** 「center」界面的入口：连上平台后交给组件画（组件本身在 `../entries/center.tsx`）。 */
import { SURFACE_IDS } from '../ids.js';
import { createExternalAgentPort } from '../data/port.js';
import type { ExternalAgentCatalog } from '../model/types.js';
import { mountSurface } from '../shared/mount.js';
import { RuntimesPage } from '../entries/center.js';

document.documentElement.dataset['surfacePage'] = 'true';
void mountSurface<ExternalAgentCatalog>(
  SURFACE_IDS.runtimes,
  (client, _appearance, _root, initialCatalog) => (
    <RuntimesPage client={client} initialCatalog={initialCatalog} />
  ),
  (client) => createExternalAgentPort(client).list(),
);
