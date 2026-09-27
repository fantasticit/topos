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
const selectedPet = params.has('nativevideo')
  ? builtInPet
  : { ...builtInPet, videoMotion: undefined };
const basePet = params.has('user')
  ? { ...selectedPet, id: 'browser-user-pet', origin: 'user' as const, motion: undefined }
  : selectedPet;
const pet = params.has('video')
  ? {
      ...basePet,
      videoMotion: {
        schemaVersion: 1 as const,
        renderer: 'topos-video-v1' as const,
        actions: [
          'idle',
          'run-right',
          'run-left',
          'wave',
          'jump',
          'failed',
          'waiting',
          'working',
          'review',
        ].map((id, row) => ({
          id: id as
            | 'idle'
            | 'run-right'
            | 'run-left'
            | 'wave'
            | 'jump'
            | 'failed'
            | 'waiting'
            | 'working'
            | 'review',
          row,
          src: `/test-media/${id}.webm`,
          poster: basePet.spritesheet,
        })),
      },
    }
  : basePet;

createRoot(document.getElementById('root') as HTMLElement).render(
  <DesktopPet phase={params.has('idle') ? 'idle' : 'running'} standalone pet={pet} />,
);
