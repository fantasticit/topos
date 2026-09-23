import { createRoot } from 'react-dom/client';

import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import { PagePreviewPane } from '@/features/conversation/index.js';
import previewStyles from '@/features/conversation/ui/preview/page-preview.module.css';

createRoot(document.getElementById('root') as HTMLElement).render(
  <>
    <PagePreviewPane
      url="http://127.0.0.1:1/"
      opened={1}
      timeoutMs={60_000}
      onClose={() => undefined}
    />
    <div className={previewStyles.state} data-page-state-probe="true" />
  </>,
);
