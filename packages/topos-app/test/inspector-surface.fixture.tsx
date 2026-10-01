import { createRoot } from 'react-dom/client';

import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import { PagePreviewPane } from '@/features/conversation/ui/preview/PagePreviewPane.js';
import previewStyles from '@/features/conversation/ui/preview/page-preview.module.css';

createRoot(document.getElementById('root') as HTMLElement).render(
  <>
    <PagePreviewPane
      url={null}
      address=""
      revision={0}
      canBack={false}
      canForward={false}
      error={null}
      setAddress={() => undefined}
      submit={() => undefined}
      back={() => undefined}
      forward={() => undefined}
      reload={() => undefined}
      timeoutMs={60_000}
    />
    <div className={previewStyles.state} data-page-state-probe="true" />
  </>,
);
