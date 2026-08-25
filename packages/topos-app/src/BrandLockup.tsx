import brandMark from './assets/xiangwai-white-background-mark.png';
import { BRAND_NAME, BRAND_TAGLINE } from './brand.js';
import styles from './brand-lockup.module.css';

/** 侧栏中的统一品牌标志。 */
export function BrandLockup(props: { version?: string | undefined }) {
  return (
    <div className={styles.lockup} data-brand-lockup={BRAND_NAME}>
      <img
        className={styles.mark}
        src={brandMark}
        role="img"
        aria-label={BRAND_NAME}
        draggable={false}
      />
      <div className={styles.words}>
        <div className={styles.wordmark} data-brand-name={BRAND_NAME}>
          {BRAND_NAME}
        </div>
        <div className={styles.tagline}>{BRAND_TAGLINE}</div>
      </div>
      {props.version === undefined ? null : (
        <span className={styles.version} data-app-version={props.version}>
          {props.version}
        </span>
      )}
    </div>
  );
}
