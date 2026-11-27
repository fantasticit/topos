import brandLockup from '../../assets/meyli/logos/meyli-lockup-forest.svg';
import darkBrandLockup from '../../assets/meyli/logos/meyli-lockup-cream.svg';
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
