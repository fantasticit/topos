import brandLockup from '../../assets/xiaoda-lockup.png';
import { BRAND_NAME } from '../lib/brand.js';
import styles from './brand-lockup.module.css';

/** 侧栏中的统一品牌标志。 */
export function BrandLockup() {
  return (
    <div className={styles.lockup} data-brand-lockup={BRAND_NAME}>
      <img className={styles.artwork} src={brandLockup} alt={BRAND_NAME} draggable={false} />
      <span
        className={styles.wordmarkContrast}
        data-brand-wordmark-contrast="true"
        aria-hidden="true"
      />
    </div>
  );
}
