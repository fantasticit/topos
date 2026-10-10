/** 「details」界面的入口：连上平台后交给组件画（组件本身在 `../entries/details.tsx`）。 */
import { SURFACE_IDS } from '../ids.js';
import { mountSurface } from '../shared/mount.js';
import { TaskDetailsPanel } from '../entries/details.js';

document.documentElement.dataset['surfacePage'] = 'true';
void mountSurface(SURFACE_IDS.taskDetails, (client) => (
  <div style={{ padding: 16 }}>
    <TaskDetailsPanel client={client} />
  </div>
));
