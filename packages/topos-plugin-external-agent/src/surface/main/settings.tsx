/** 「settings」界面的入口：连上平台后交给组件画（组件本身在 `../entries/settings.tsx`）。 */
import { SURFACE_IDS } from '../ids.js';
import { mountSurface } from '../shared/mount.js';
import { ConversationSettingsPane } from '../entries/settings.js';

void mountSurface(SURFACE_IDS.conversationSettings, (client, _appearance, root) => (
  <ConversationSettingsPane client={client} root={root} />
));
