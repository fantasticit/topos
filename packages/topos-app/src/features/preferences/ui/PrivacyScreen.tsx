import { forwardRef, type HTMLAttributes } from 'react';
import styles from './preferences-v6.module.css';
export const PrivacyScreen = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  (props, ref) => <div {...props} ref={ref} className={styles.privacy} />,
);
PrivacyScreen.displayName = 'PrivacyScreen';
