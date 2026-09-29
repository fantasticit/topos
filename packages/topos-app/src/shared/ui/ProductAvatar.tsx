import productAvatar from '../../assets/xiaoda-product-avatar.png';
import darkProductAvatar from '../../assets/xiaoda-product-avatar-dark.png';
import { cx } from '../lib/cx.js';
import styles from './product-avatar.module.css';

/** 内置产品身份的亮暗两份完整资产；外围槽位继续决定尺寸与裁切。 */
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
