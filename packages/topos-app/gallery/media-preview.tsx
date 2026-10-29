import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';

import { FilePreviewPane } from '@topos/ui/shared/file-preview/ui/FilePreviewPane.js';
import { InlineFilePreview } from '@/features/conversation/ui/transcript/InlineFilePreview.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import 'antd/dist/reset.css';

type MediaItem = { id: string; name: string; mediaType: string; bytes: string };

async function itemOf(name: string, mediaType: string): Promise<MediaItem> {
  const response = await fetch(`/gallery/fixtures/media-preview-sample.${name.split('.').at(-1)}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { id: name, name, mediaType, bytes: btoa(String.fromCharCode(...bytes)) };
}

function Gallery() {
  const [items, setItems] = useState<MediaItem[]>([]);
  useEffect(() => {
    void Promise.all([itemOf('demo.mp4', 'video/mp4'), itemOf('recording.mp3', 'audio/mpeg')]).then(
      setItems,
    );
  }, []);
  return (
    <main
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gap: 24,
        padding: 24,
      }}
    >
      {items.map((item) => (
        <section key={item.id} style={{ height: 390, minWidth: 0 }}>
          <FilePreviewPane
            item={item}
            onClose={() => setItems((current) => current.filter((entry) => entry.id !== item.id))}
          />
        </section>
      ))}
      {items[0] === undefined ? null : (
        <section style={{ minWidth: 0 }} data-media-inline-fixture="true">
          <InlineFilePreview
            fileId={items[0].id}
            name={items[0].name}
            onRetrieve={async () => items[0]}
          />
        </section>
      )}
      {items[1] === undefined ? null : (
        <section style={{ minWidth: 0 }} data-media-inline-audio-fixture="true">
          <InlineFilePreview
            fileId={items[1].id}
            name={items[1].name}
            onRetrieve={async () => items[1]}
          />
        </section>
      )}
      {items[0] === undefined ? null : (
        <section style={{ minWidth: 0 }} data-media-inline-versions-fixture="true">
          <InlineFilePreview
            fileId="revised-video"
            name={items[0].name}
            supersedes="previous-video"
            onRetrieve={async () => items[0]}
          />
        </section>
      )}
      {items[1] === undefined ? null : (
        <section style={{ minWidth: 0 }} data-media-inline-audio-versions-fixture="true">
          <InlineFilePreview
            fileId="revised-audio"
            name={items[1].name}
            supersedes="previous-audio"
            onRetrieve={async () => items[1]}
          />
        </section>
      )}
    </main>
  );
}

document.documentElement.dataset.scheme =
  new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(<Gallery />);
}
