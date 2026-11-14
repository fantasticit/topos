import { lazy, Suspense } from 'react';

import { WaitSkeleton } from '../../ui/WaitSkeleton.js';
import styles from './monaco-code-preview.module.css';

const MonacoCodePreview = lazy(() => import('./MonacoCodePreview.js'));

/** 共用的只读文本预览：编辑器仅在打开文本内容时加载。 */
export function CodePreview(props: { name: string; text: string }) {
  return (
    <Suspense
      fallback={
        <div data-code-preview-loading="true">
          <WaitSkeleton className={styles.fallback} label="正在加载文件预览" />
        </div>
      }
    >
      <MonacoCodePreview name={props.name} text={props.text} />
    </Suspense>
  );
}
