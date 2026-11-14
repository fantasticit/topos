import { connectPluginSurface, surfaceRootOptions } from '@topos/plugin-ui-api';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { createRoot } from 'react-dom/client';

import { createRepositoryClient } from './client.js';
import { RepositoryPane } from './repository-pane.js';
import '@topos/ui/shared/theme/tokens.css';
import './surface.css';

const container = document.querySelector<HTMLElement>('#repository-pane');
if (container !== null) {
  const root = createRoot(container, surfaceRootOptions());
  const connection = connectPluginSurface('repository-items', { waitForThemeCommit: true }).then(
    createRepositoryClient,
  );
  root.render(
    <SurfaceConfigProvider scheme="light" button={{ autoInsertSpace: false }}>
      <RepositoryPane connection={connection} />
    </SurfaceConfigProvider>,
  );
}
