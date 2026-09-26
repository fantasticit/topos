import { createRoot } from 'react-dom/client';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import { BUILT_IN_ANIMATED_PETS } from '@/features/preferences/model/index.js';

const builtInPet = BUILT_IN_ANIMATED_PETS.find(
  (candidate) => candidate.id === 'obsidian-secretary',
);
if (builtInPet === undefined) {
  throw new Error('桌宠 WebGL 验收素材缺失');
}
const pet = new URLSearchParams(window.location.search).has('user')
  ? { ...builtInPet, id: 'browser-user-pet', origin: 'user' as const, smoothRows: undefined }
  : builtInPet;

createRoot(document.getElementById('root') as HTMLElement).render(
  <DesktopPet phase="running" standalone pet={pet} />,
);
