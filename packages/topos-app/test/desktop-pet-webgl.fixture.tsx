import { createRoot } from 'react-dom/client';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import { BUILT_IN_ANIMATED_PETS } from '@/features/preferences/model/index.js';

const params = new URLSearchParams(window.location.search);
const pet = BUILT_IN_ANIMATED_PETS.find(
  (candidate) => candidate.id === (params.get('pet') ?? 'mai-senpai'),
);
if (pet === undefined) {
  throw new Error('桌宠 WebGL 验收素材缺失');
}

// `random=0.1,0.9,...`：按顺序吐出的随机数，用完后恒为最后一个，让动作链可复现。
const scripted = (params.get('random') ?? '').split(',').filter(Boolean).map(Number);
if (scripted.length > 0) {
  let index = 0;
  Math.random = () => scripted[Math.min(index++, scripted.length - 1)] ?? 0;
}

const phase = (params.get('phase') ?? 'idle') as 'idle' | 'running' | 'needs-input';

createRoot(document.getElementById('root') as HTMLElement).render(
  // 这页验的是图集（v2）引擎：有视频档案的宠物会改走视频引擎，这里去掉它。
  <DesktopPet phase={phase} pet={{ ...pet, video: undefined }} />,
);
