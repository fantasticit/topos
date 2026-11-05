import { createRoot } from 'react-dom/client';
import { CalendarPage } from '../../../../packages/topos-plugin-calendar/src/surface/ui/CalendarPage.js';
import { CalendarAppearance } from '../../../../packages/topos-plugin-calendar/src/surface/appearance.js';
import '../../../../packages/topos-app/src/shared/theme/tokens.css';

document.documentElement.dataset.scheme = 'light';
createRoot(document.getElementById('root')!).render(
  <CalendarAppearance initialTheme={{}}>
    <CalendarPage
      bridge={{ call: async () => ({ items: [] }) }}
      workspaces={[]}
      onCompose={() => undefined}
    />
  </CalendarAppearance>,
);
