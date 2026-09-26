import { useState } from 'react';
import { createRoot } from 'react-dom/client';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import { desktopPetById } from '@/features/preferences/model/index.js';

/** 主题光效的真实浏览器夹具：一只带主题光效的内置宠物，按钮在运行与空闲之间切换。 */
function Preview() {
  const [running, setRunning] = useState(true);
  return (
    <div style={{ position: 'relative', margin: '280px 40px 0', width: 192, height: 24 }}>
      <button type="button" data-toggle-phase onClick={() => setRunning((value) => !value)}>
        切换
      </button>
      <DesktopPet phase={running ? 'running' : 'idle'} pet={desktopPetById('azure-muse', [])} />
    </div>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<Preview />);
