/** 「turn」界面的入口：连上平台后交给组件画（组件本身在 `../entries/turn.tsx`）。 */
import { SURFACE_IDS } from '../ids.js';
import { mountSurface } from '../shared/mount.js';
import { TurnFooters } from '../entries/turn.js';

document.documentElement.dataset['surfaceInline'] = 'true';
void mountSurface(SURFACE_IDS.turnFooter, (client, _appearance, root) => (
  <TurnFooters client={client} root={root} />
));
