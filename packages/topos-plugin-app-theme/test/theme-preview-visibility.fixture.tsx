import { createRoot } from 'react-dom/client';

import type { SurfaceThemePack } from '@/surface/model.js';
import { ThemePreview } from '@/surface/theme-preview.js';
import '@/surface/standalone.css';

const packs: SurfaceThemePack[] = Array.from({ length: 80 }, (_, index) => ({
  id: `user-${String(index)}`,
  name: index === 79 ? `主题 ${'很长的名称'.repeat(24)}` : `主题 ${String(index)}`,
  origin: 'user',
  appearance: 'light',
  hero: `data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="gray"/></svg>',
  )}`,
}));

createRoot(document.getElementById('root')!).render(
  <main>
    <div className="theme-grid">
      {packs.map((pack) => (
        <div className="theme-card" key={pack.id}>
          <ThemePreview pack={pack} />
          <span>{pack.name}</span>
        </div>
      ))}
    </div>
  </main>,
);
