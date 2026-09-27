import { createRoot } from 'react-dom/client';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import { BUILT_IN_ANIMATED_PETS } from '@/features/preferences/model/index.js';

const params = new URLSearchParams(window.location.search);
function fixturePetId(): string {
  const requested = params.get('pet');
  if (requested !== null) {
    return requested;
  }
  if (params.has('tiled')) {
    return 'obsidian-secretary';
  }
  return params.has('hd') ? 'azure-muse' : 'crimson-fox-agent';
}
const builtInPet = BUILT_IN_ANIMATED_PETS.find((candidate) => candidate.id === fixturePetId());
if (builtInPet === undefined) {
  throw new Error('桌宠 WebGL 验收素材缺失');
}
const basePet = params.has('user')
  ? { ...builtInPet, id: 'browser-user-pet', origin: 'user' as const }
  : builtInPet;

createRoot(document.getElementById('root') as HTMLElement).render(
  <DesktopPet phase={params.has('idle') ? 'idle' : 'running'} standalone pet={basePet} />,
);
