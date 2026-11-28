import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { useEffect, useRef, type ReactNode } from 'react';

import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import styles from './channel-settings.module.css';

/** 设置正文保留原位导航；会话中的配置仍使用受保护的浮层。 */
export function ConnectorDetail(props: {
  inline?: boolean | undefined;
  title: string;
  footer?: ReactNode;
  children: ReactNode;
  onClose(): void;
}) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (props.inline) {
      const first = section.current?.querySelector<HTMLElement>(
        'input:not([type="hidden"]):not(:disabled), textarea:not(:disabled)',
      );
      first?.focus({ preventScroll: true });
    }
  }, [props.inline]);
  if (!props.inline) {
    return (
      <AppModal
        open
        title={props.title}
        onCancel={props.onClose}
        footer={props.footer ?? null}
        width={760}
        destroyOnHidden
      >
        {props.children}
      </AppModal>
    );
  }
  return (
    <section ref={section} className={styles.detail} aria-label={props.title}>
      <header className={styles.toolbar}>
        <h2>{props.title}</h2>
        <BackButton onClick={props.onClose}>返回连接列表</BackButton>
      </header>
      {props.children}
      {props.footer && <footer className={styles.toolbar}>{props.footer}</footer>}
    </section>
  );
}
