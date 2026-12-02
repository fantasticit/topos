/** 「grant」界面的入口：连上平台后交给组件画（组件本身在 `../entries/grant.tsx`）。 */
import { SURFACE_IDS } from '../ids.js';
import { mountSurface } from '../shared/mount.js';
import { GrantBand } from '../entries/grant.js';

document.documentElement.dataset['surfaceInline'] = 'true';
void mountSurface(SURFACE_IDS.grantRow, (client, _appearance, root) => (
  <GrantBand client={client} root={root} />
));
