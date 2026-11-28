import type { ComponentProps } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '../../controls.js';
import styles from './back-button.module.css';

/** 返回动作共用内容边缘，不向文字和图标之间再叠一层按钮内边距。 */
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
