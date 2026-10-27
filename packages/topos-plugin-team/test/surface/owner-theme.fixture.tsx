import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import { createRoot } from 'react-dom/client';
import type { SummonCard } from '@topos/ui/surface.js';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';

import { OwnerSummonCatalog } from '@/surface/OwnerSummonCatalog.js';

const cards: readonly SummonCard[] = [
  {
    kind: 'expert',
    provider: 'expert-package',
    id: 'writer',
    lead: 'writer',
    members: [],
    displayName: '内容创作',
    profession: '内容专家',
    displayDescription: '生成并编辑多平台内容。',
  },
];

createRoot(document.getElementById('root') as HTMLElement).render(
  <SurfaceConfigProvider scheme="dark">
    <OwnerSummonCatalog cards={cards} />
  </SurfaceConfigProvider>,
);
