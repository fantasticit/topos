import { createRoot } from 'react-dom/client';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import { PetWebglRenderer } from '@/features/conversation/ui/composer/pet-webgl-renderer.js';
import { BUILT_IN_ANIMATED_PETS } from '@/features/preferences/model/index.js';

declare global {
  interface Window {
    __probePetInterpolatedRgba: () => Promise<readonly number[]>;
  }
}

window.__probePetInterpolatedRgba = async () => {
  const texture = document.createElement('canvas');
  texture.width = 2;
  texture.height = 1;
  const textureContext = texture.getContext('2d');
  if (textureContext === null) {
    throw new Error('透明度探针无法创建 2D 纹理');
  }
  textureContext.fillStyle = 'rgba(255, 0, 0, 0.25)';
  textureContext.fillRect(0, 0, 1, 1);
  textureContext.fillStyle = 'rgba(0, 0, 255, 0.75)';
  textureContext.fillRect(1, 0, 1, 1);

  const canvas = document.createElement('canvas');
  canvas.style.width = '16px';
  canvas.style.height = '16px';
  document.body.append(canvas);
  const renderer = new PetWebglRenderer(canvas);
  await new Promise<void>((resolve, reject) => {
    renderer.start(
      {
        primary: {
          url: texture.toDataURL('image/png'),
          columns: 2,
          rows: 1,
          row: 0,
          frameCount: 2,
          frameDuration: 10_000,
          interpolate: true,
        },
      },
      {
        loop: true,
        reducedMotion: false,
        startedAt: performance.now() - 5_000,
        onReady: () => resolve(),
        onUnavailable: (reason) => reject(reason),
        onComplete: () => undefined,
      },
    );
  });
  const gl = canvas.getContext('webgl');
  if (gl === null) {
    throw new Error('透明度探针无法创建 WebGL 上下文');
  }
  const pixel = new Uint8Array(4);
  gl.readPixels(8, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  renderer.dispose();
  canvas.remove();
  return Array.from(pixel);
};

const params = new URLSearchParams(window.location.search);
function fixturePetId(): string {
  if (params.has('tiled')) {
    return 'obsidian-secretary';
  }
  return params.has('hd') ? 'azure-muse' : 'crimson-fox-agent';
}
const builtInPet = BUILT_IN_ANIMATED_PETS.find((candidate) => candidate.id === fixturePetId());
if (builtInPet === undefined) {
  throw new Error('桌宠 WebGL 验收素材缺失');
}
const pet = params.has('user')
  ? { ...builtInPet, id: 'browser-user-pet', origin: 'user' as const, motion: undefined }
  : builtInPet;

createRoot(document.getElementById('root') as HTMLElement).render(
  <DesktopPet phase="running" standalone pet={pet} />,
);
