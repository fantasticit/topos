import { createRoot } from 'react-dom/client';
import { petVideoProfileOf } from '@topos/plugin-desktop-pet/browser';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import { DEFAULT_DESKTOP_PET } from '@/features/preferences/model/index.js';
import manifest from './fixtures/pet-video/pet.json';

const params = new URLSearchParams(window.location.search);
// `chain=move`：动作链只抽行走，验证输入框旁按播放时间平移。
const weights = params.get('chain') === 'move' ? { idle: 0, turn: 0, move: 100 } : manifest.weights;
const profile = petVideoProfileOf(
  { ...manifest, weights },
  (clip, ext) => `/test/fixtures/pet-video/clips/${clip}.${ext}`,
);
if (profile === undefined) {
  throw new Error('测试视频宠物清单无效');
}
const phase = (params.get('phase') ?? 'idle') as 'idle' | 'running';

createRoot(document.getElementById('root') as HTMLElement).render(
  <DesktopPet phase={phase} pet={{ ...DEFAULT_DESKTOP_PET, video: profile }} />,
);
