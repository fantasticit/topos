/** 「settings」界面的入口：连上平台后交给组件画（组件本身在 `../entries/settings.tsx`）。 */
import { SURFACE_IDS } from '../ids.js';
import { mountSurface } from '../shared/mount.js';
import { ConversationSettingsPane } from '../entries/settings.js';

// 设置由外层滚动，文档根按内容测高，避免全屏根的 overflow 截断表单。
document.documentElement.dataset['surfaceInline'] = 'true';

void mountSurface(SURFACE_IDS.conversationSettings, (client, _appearance, root) => (
  <ConversationSettingsPane client={client} root={root} />
));
