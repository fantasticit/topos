import { lazy, Suspense } from 'react';

import styles from './code-preview.module.css';

const MonacoCodePreview = lazy(() => import('./monaco-code-preview.js'));

export function CodePreview(props: { readonly name: string; readonly text: string }) {
  return (
    <Suspense
      fallback={
        <div className={styles.fallback} role="status" data-code-preview-loading="true">
          正在加载记录预览…
        </div>
      }
    >
      <MonacoCodePreview name={props.name} text={props.text} />
    </Suspense>
  );
}
