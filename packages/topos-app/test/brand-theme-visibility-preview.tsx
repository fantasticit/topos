import { createRoot } from 'react-dom/client';

import transcriptStyles from '@/features/conversation/ui/transcript/app-transcript.module.css';
import { BrandLockup } from '@/shared/ui/BrandLockup.js';
import { ProductAvatar } from '@/shared/ui/ProductAvatar.js';
import pickerStyles from '@/shared/ui/picker.module.css';

/** 品牌表面的真实层叠夹具；浏览器用例负责验证亮暗资产的最终可见性。 */
function Preview() {
  return (
    <main>
      <section data-brand-surface="lockup">
        <BrandLockup />
      </section>
      <section data-brand-surface="product-avatar-recipient">
        <span className={`${pickerStyles.logo} ${pickerStyles.logoMark}`}>
          <ProductAvatar />
        </span>
      </section>
      <section data-brand-surface="product-avatar-transcript">
        <span className={transcriptStyles.avatar}>
          <ProductAvatar className={transcriptStyles.brandAvatar} />
        </span>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<Preview />);
