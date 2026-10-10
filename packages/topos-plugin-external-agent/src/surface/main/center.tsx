/** 「center」界面的入口：连上平台后交给组件画（组件本身在 `../entries/center.tsx`）。 */
import { SURFACE_IDS } from '../ids.js';
import { mountSurface } from '../shared/mount.js';
import { RuntimesPage } from '../entries/center.js';

document.documentElement.dataset['surfacePage'] = 'true';
void mountSurface(SURFACE_IDS.runtimes, (client) => <RuntimesPage client={client} />);
