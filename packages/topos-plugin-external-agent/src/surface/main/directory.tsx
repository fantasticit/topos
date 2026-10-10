/** 「directory」界面的入口：连上平台后交给组件画（组件本身在 `../entries/directory.tsx`）。 */
import { SURFACE_IDS } from '../ids.js';
import { mountSurface } from '../shared/mount.js';
import { DirectoryPopover } from '../entries/directory.js';

void mountSurface(SURFACE_IDS.sessionDirectory, (client, _appearance, root) => (
  <DirectoryPopover client={client} root={root} />
));
