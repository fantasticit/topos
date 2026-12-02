import type { ComponentProps } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '../../controls.js';
import styles from './back-button.module.css';

/** 小号返回保留图标与文字链接，悬停边缘留出点击和焦点空间。 */
export function BackButton({
  children = '返回',
  iconSize = 16,
  className,
  ...props
}: ComponentProps<typeof Button> & { readonly iconSize?: number }) {
  return (
    <Button
      {...props}
      type="text"
      htmlType="button"
      icon={<ArrowLeft size={iconSize} />}
      className={`${styles.back} ${className ?? ''}`}
      data-back-button
    >
      {children}
    </Button>
  );
}

/** 大标题保持静态，返回操作只占圆形箭头区域。 */
export function BackHeading({ children, ...props }: ComponentProps<typeof Button>) {
  return (
    <div className={styles.heading}>
      <BackButton
        {...props}
        aria-label="返回"
        iconSize={20}
        shape="circle"
        className={styles.arrow ?? ''}
      >
        {null}
      </BackButton>
      <h1>{children}</h1>
    </div>
  );
}
