import productAvatar from '../../assets/meyli/meyli-app-icon-128.png';
import darkProductAvatar from '../../assets/meyli/meyli-app-icon-128.png';
import { cx } from '../lib/cx.js';
import styles from './product-avatar.module.css';

/** 内置产品身份与应用图标使用同一资产；外围槽位继续决定尺寸与裁切。 */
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
