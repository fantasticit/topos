/** 「identity」界面的入口：连上平台后交给组件画（组件本身在 `../entries/identity.tsx`）。 */
import { SURFACE_IDS } from '../ids.js';
import { mountSurface } from '../shared/mount.js';
import { IdentityBand } from '../entries/identity.js';

document.documentElement.dataset['surfaceInline'] = 'true';
void mountSurface(SURFACE_IDS.sessionIdentity, (client, _appearance, root) => (
  <IdentityBand client={client} root={root} />
));
