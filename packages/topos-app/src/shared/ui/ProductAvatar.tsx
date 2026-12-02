import productAvatar from '../../assets/meyli/meyli-portrait-256.png';
import darkProductAvatar from '../../assets/meyli/meyli-portrait-256.png';
import { cx } from '../lib/cx.js';
import styles from './product-avatar.module.css';

/** 内置产品身份使用全出血肖像；外围槽位决定尺寸与圆形裁切。 */
export function ProductAvatar(props: { readonly className?: string | undefined }) {
  return (
    <>
      <img
        className={cx(props.className, styles.light)}
        src={productAvatar}
        alt=""
        aria-hidden="true"
        draggable={false}
        data-brand-avatar="true"
        data-product-avatar-theme="light"
      />
      <img
        className={cx(props.className, styles.dark)}
        src={darkProductAvatar}
        alt=""
        aria-hidden="true"
        draggable={false}
        data-brand-avatar="true"
        data-product-avatar-theme="dark"
      />
    </>
  );
}
