import { Segmented } from 'antd';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { loadDocxPreview, type DocxPreview as DocxContent } from '../model/docx-preview.js';
import { bytesFromBase64 } from '../model/file-preview.js';
import { loadSheetPages, type SheetPage } from '../model/sheet-preview.js';
import { WaitSkeleton } from '../../ui/WaitSkeleton.js';
import styles from './office-preview.module.css';
import { UnsupportedPreview } from './UnsupportedPreview.js';

type Loaded<T> =
  | { readonly phase: 'loading' }
  | { readonly phase: 'ready'; readonly value: T }
  | { readonly phase: 'failed' };

/**
 * 解析器按需加载、在本机解析。换了一份内容就从头来过；卸载后迟到的结果丢掉，
 * 不写进已经不在屏幕上的组件。
 */
function useLoaded<T>(bytes: string, load: (bytes: Uint8Array) => Promise<T>): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>({ phase: 'loading' });
  useEffect(() => {
    let disposed = false;
    setState({ phase: 'loading' });
    void Promise.resolve()
      .then(() => load(bytesFromBase64(bytes)))
      .then(
        (value) => {
          if (!disposed) {
            setState({ phase: 'ready', value });
          }
        },
        () => {
          if (!disposed) {
            setState({ phase: 'failed' });
          }
        },
      );
    return () => {
      disposed = true;
    };
  }, [bytes, load]);
  return state;
}

function countText(value: number): string {
  return value.toLocaleString('zh-CN');
}

function SheetTable(props: { page: SheetPage }) {
  const [head, ...body] = props.page.rows;
  return (
    <div
      className={styles.sheetScroll}
      data-preview-sheet-scroll="true"
      data-selectable
      role="region"
      aria-label={props.page.name}
      tabIndex={0}
    >
      <table className={styles.table}>
        {head === undefined ? null : (
          <thead>
            <tr>
              {head.map((cell, column) => (
                <th key={column} scope="col" data-numeric={String(cell.numeric)}>
                  {cell.text}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {body.map((row, index) => (
            <tr key={index}>
              {row.map((cell, column) => (
                <td key={column} data-numeric={String(cell.numeric)}>
                  {cell.text}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * xlsx 的表格档：每个工作表最多画前若干行，多工作表时底部切换。
 * 少画了就当场说出来，并指向能看全的那条路（用默认应用打开）。
 */
export function SheetPreview(props: { readonly name: string; readonly bytes: string }) {
  const state = useLoaded(props.bytes, loadSheetPages);
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [props.bytes]);
  if (state.phase === 'loading') {
    return <WaitSkeleton className={styles.loading} label="正在准备预览…" />;
  }
  if (state.phase === 'failed') {
    return <UnsupportedPreview name={props.name} failed />;
  }
  const pages = state.value;
  const page = pages[Math.min(active, pages.length - 1)];
  if (page === undefined) {
    return <UnsupportedPreview name={props.name} failed />;
  }
  const truncated = page.totalRows > page.rows.length;
  return (
    <section className={styles.sheet} data-preview-sheet="true" data-preview-sheet-name={page.name}>
      <SheetTable page={page} />
      {truncated ? (
        <p className={styles.notice} data-preview-sheet-truncated="true">
          仅显示前 {countText(page.rows.length)} 行，共 {countText(page.totalRows)}{' '}
          行。完整内容请用默认应用打开。
        </p>
      ) : null}
      {pages.length > 1 ? (
        <div className={styles.tabs} data-preview-sheet-tabs="true">
          <Segmented
            size="small"
            value={Math.min(active, pages.length - 1)}
            options={pages.map((item, index) => ({ label: item.name, value: index }))}
            onChange={(value) => setActive(Number(value))}
          />
        </div>
      ) : null}
    </section>
  );
}

/**
 * docx 的只读档。正文是消毒后的节点（见 `docx-preview.ts`），逐个克隆进挂载点；
 * 转换有省略时在正文下方说明，并指向默认应用。
 */
export function DocxPreview(props: { readonly name: string; readonly bytes: string }) {
  const state = useLoaded(props.bytes, loadDocxPreview);
  if (state.phase === 'loading') {
    return <WaitSkeleton className={styles.loading} label="正在准备预览…" />;
  }
  if (state.phase === 'failed') {
    return <UnsupportedPreview name={props.name} failed />;
  }
  return <DocxBody content={state.value} />;
}

function DocxBody(props: { content: DocxContent }) {
  const mountRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const mount = mountRef.current;
    if (mount === null) {
      return;
    }
    mount.replaceChildren(...props.content.nodes.map((node) => document.importNode(node, true)));
  }, [props.content]);
  return (
    <article className={styles.docx} data-preview-docx="true">
      <div ref={mountRef} className={styles.docxContent} data-selectable />
      {props.content.degraded ? (
        <p className={styles.notice} data-preview-docx-degraded="true">
          部分格式无法在此显示，用默认应用打开可查看完整排版。
        </p>
      ) : null}
    </article>
  );
}
