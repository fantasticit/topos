import type { ReactNode } from 'react';

import styles from './automation-editor.module.css';

export function AutomationSection(props: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className={styles.sectionCard}>
      <header className={styles.sectionHead}>
        <h2>{props.title}</h2>
        <p>{props.description}</p>
      </header>
      {props.children}
    </section>
  );
}
