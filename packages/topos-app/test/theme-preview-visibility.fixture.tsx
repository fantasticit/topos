import { createRoot } from 'react-dom/client';

import { ThemeCenter } from '@/features/preferences/ui/ThemeCenter.js';
import { NATIVE_SKIN, type SkinManifest } from '@/shared/theme/skin.js';
import '@/shared/theme/tokens.css';

const skins: SkinManifest[] = Array.from({ length: 80 }, (_, index) => ({
  ...NATIVE_SKIN,
  id: `user-${index}`,
  name: `主题 ${index}`,
  origin: 'user',
  hero: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="gray"/></svg>`)}`,
}));

createRoot(document.getElementById('root')!).render(
  <ThemeCenter
    scheme="light"
    font=""
    typeSize={14}
    monoFont=""
    codeSize={13}
    motion="system"
    fontSmoothing
    skin={NATIVE_SKIN}
    skins={skins}
    dispatch={() => undefined}
  />,
);
