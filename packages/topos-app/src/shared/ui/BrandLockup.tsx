const brandLockup = new URL('../../assets/meyli/logos/meyli-lockup-forest.svg', import.meta.url)
  .href;
const darkBrandLockup = new URL('../../assets/meyli/logos/meyli-lockup-cream.svg', import.meta.url)
  .href;
import { BRAND_NAME } from '../lib/brand.js';
import styles from './brand-lockup.module.css';

/** 侧栏中的统一品牌标志。 */
export function BrandLockup() {
  return (
    <div className={styles.lockup} data-brand-lockup={BRAND_NAME}>
      <img
        className={`${styles.artwork} ${styles.lightArtwork}`}
        data-brand-theme="light"
        src={brandLockup}
        alt={BRAND_NAME}
        draggable={false}
      />
      <img
        className={`${styles.artwork} ${styles.darkArtwork}`}
        data-brand-theme="dark"
        src={darkBrandLockup}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
    </div>
  );
}
