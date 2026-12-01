import { createRoot } from 'react-dom/client';
import { IdentityAvatar } from '@topos/ui/shared/ui/IdentityAvatar.js';
import { ProductAvatar } from '@/shared/ui/ProductAvatar.js';
import { Launchpad } from '@/app/composition/Launchpad.js';
import transcript from '@/features/conversation/ui/transcript/app-transcript.module.css';
import picker from '@/shared/ui/picker.module.css';
import companion from '../packages/topos-plugin-companions/assets/meyli-face.png';
import '@/shared/theme/tokens.css';

const params = new URLSearchParams(location.search);
document.documentElement.dataset.scheme = params.get('scheme') ?? 'light';
createRoot(document.getElementById('root')!).render(
  <main>
    <section data-r32="identity">
      <IdentityAvatar src={companion} name="梅莉" size={24} />
    </section>
    <section data-r32="sidebar">
      <IdentityAvatar src={companion} name="梅莉" size={32} />
    </section>
    <section data-r32="launchpad">
      <Launchpad />
    </section>
    <section data-r32="transcript">
      <span className={transcript.avatar}>
        <ProductAvatar className={transcript.brandAvatar} />
      </span>
    </section>
    <section data-r32="picker">
      <span className={`${picker.logo} ${picker.logoMark}`}>
        <ProductAvatar />
      </span>
    </section>
  </main>,
);
