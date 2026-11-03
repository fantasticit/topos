/** 「runs」界面的入口：连上平台后交给组件画（组件本身在 `../entries/runs.tsx`）。 */
import { SURFACE_IDS } from '../ids.js';
import { mountSurface } from '../shared/mount.js';
import { RunsSection } from '../entries/runs.js';

document.documentElement.dataset['surfaceInline'] = 'true';
void mountSurface(SURFACE_IDS.runs, (client, _appearance, root) => (
  <RunsSection client={client} root={root} />
));
