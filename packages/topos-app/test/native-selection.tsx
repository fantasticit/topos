import { createRoot } from 'react-dom/client';
import { applyNativeChrome } from '@/platform/desktop/native-chrome.js';
import { FilePreviewBody } from '@topos/ui/shared/file-preview/ui/FilePreviewBody.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/native-chrome.css';

Object.assign(window, { __TAURI__: { core: {} } });
applyNativeChrome(window);
document.documentElement.dataset.scheme = 'light';
createRoot(document.getElementById('root')!).render(
  <main style={{ padding: 32 }}>
    <div data-tauri-drag-region>Window</div>
    <h2>Selection</h2>
    <p>Copyable</p>
    <button>Action</button>
    <section style={{ height: 300 }}>
      <FilePreviewBody
        mode="text"
        name="sample.ts"
        item={{ name: 'sample.ts', bytes: btoa('const result = 42;'), mediaType: 'text/plain' }}
      />
    </section>
    <section>
      <FilePreviewBody
        mode="markdown"
        name="sample.md"
        item={{
          name: 'sample.md',
          bytes: btoa('## Markdown\n\nCopyable'),
          mediaType: 'text/markdown',
        }}
      />
    </section>
  </main>,
);
