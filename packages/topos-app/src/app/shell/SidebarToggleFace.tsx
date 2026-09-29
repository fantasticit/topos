import { SidebarSimple } from '@phosphor-icons/react';

import brandMark from '../../assets/xiaoda-mark.png';
import darkBrandMark from '../../assets/xiaoda-mark-dark.png';
import styles from '../../shared/ui/sidebar.module.css';

/** 侧栏收起按钮的品牌面与操作面；可见性完全由侧栏样式和输入方式决定。 */
export function SidebarToggleFace() {
  return (
    <span className={styles.toggleFace} data-sidebar-toggle-face="">
      <img
        className={`${styles.toggleMark} ${styles.toggleMarkLight}`}
        data-toggle-layer="mark"
        data-brand-theme="light"
        src={brandMark}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      <img
        className={`${styles.toggleMark} ${styles.toggleMarkDark}`}
        data-toggle-layer="mark"
        data-brand-theme="dark"
        src={darkBrandMark}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      <SidebarSimple className={styles.togglePanel} data-toggle-layer="panel" size={16} />
    </span>
  );
}
