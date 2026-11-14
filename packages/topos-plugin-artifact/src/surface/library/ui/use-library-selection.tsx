import { ChatCircleDots } from '@phosphor-icons/react';
import { Alert, Button, type TableProps } from 'antd';
import { useEffect, useRef, useState, type ComponentRef, type Key } from 'react';
import type { LibraryRow } from '../model/library-row.js';
import { mentionPlainText } from '@topos/ui/shared/lib/mention.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import { libraryRowKeyOf } from '../model/library-hierarchy.js';
import { isDirectoryNode, type LibraryTreeNode } from '../model/library-tree.js';
import styles from './app-library.module.css';

export function useLibrarySelection(
  rows: readonly LibraryRow[],
  remove: ((row: LibraryRow) => Promise<void>) | undefined,
  addToTask: ((rows: readonly LibraryRow[], signal: AbortSignal) => Promise<void>) | undefined,
) {
  const [keys, setKeys] = useState<Key[]>([]);
  const [pending, setPending] = useState<readonly LibraryRow[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const selectAllRef = useRef<ComponentRef<typeof Button>>(null);
  const preparation = useRef<AbortController | null>(null);
  useEffect(() => () => preparation.current?.abort(), []);
  const [addError, setAddError] = useState<string | null>(null);
  const selectable = remove !== undefined || addToTask !== undefined;
  const add = async () => {
    if (running.current || addToTask === undefined || selected.length === 0) {
      return;
    }
    const controller = new AbortController();
    preparation.current = controller;
    running.current = true;
    setBusy(true);
    setAddError(null);
    try {
      await addToTask(selected, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        setAddError(error instanceof Error ? error.message : '无法添加文件，请重试。');
      }
    } finally {
      running.current = false;
      if (!controller.signal.aborted) {
        setBusy(false);
      }
    }
  };
  const eligible = rows.filter((row) => row.workspaceId !== undefined);
  /*
   * **选中态记的是表格那套键，不是 `row.id`。**
   *
   * 表格的 `rowKey` 是 `treeKey`（`libraryRowKeyOf` 造的那个），`onChange` 回来的
   * 也是它；拿 `row.id` 去比等于在两个不相交的键空间之间对账，结果恒为空——
   * 勾一下当场弹回未选、「已选」永远是 0。两边现在都走同一个函数。
   *
   * 用 `Set` 而不是 `keys.includes`：「全选筛选结果」一次能放进几千个键，
   * 数组查找会把每次重画变成平方级。
   */
  const picked = new Set(keys.map((key) => String(key)));
  const selected = eligible.filter((row) => picked.has(libraryRowKeyOf(row)));
  useEffect(() => {
    const allowed = new Set(rows.map((row) => libraryRowKeyOf(row)));
    setKeys((current) => {
      const next = current.filter((key) => allowed.has(String(key)));
      return next.length === current.length ? current : next;
    });
  }, [rows]);
  const confirm = async () => {
    if (running.current || pending === null || remove === undefined) {
      return;
    }
    running.current = true;
    setBusy(true);
    const failed: LibraryRow[] = [];
    const reasons: string[] = [];
    for (const row of pending) {
      try {
        await remove(row);
        setKeys((current) => current.filter((key) => key !== libraryRowKeyOf(row)));
      } catch (error) {
        failed.push(row);
        reasons.push(
          `${row.name}：${error instanceof Error ? error.message : '删除失败，请重试。'}`,
        );
      }
    }
    setErrors(reasons);
    setPending(failed.length === 0 ? null : failed);
    setBusy(false);
    running.current = false;
  };
  const rowSelection: TableProps<LibraryTreeNode>['rowSelection'] = {
    selectedRowKeys: selected.map((row) => libraryRowKeyOf(row)),
    onChange: (next) => setKeys([...next]),
    checkStrictly: true,
    columnWidth: 40,
    getCheckboxProps: (row) => ({
      disabled: busy || isDirectoryNode(row) || row.workspaceId === undefined,
      'aria-label': `选择文件：${mentionPlainText(row.name)}`,
    }),
    renderCell: (_checked, record, _index, node) =>
      isDirectoryNode(record) ? null : (
        <span onClick={(event) => event.stopPropagation()}>{node}</span>
      ),
  };
  return {
    rowSelection: selectable ? rowSelection : undefined,
    selectAll: selectable ? (
      <Button
        ref={selectAllRef}
        type="text"
        disabled={busy || eligible.length === 0}
        onClick={() => setKeys(eligible.map((row) => libraryRowKeyOf(row)))}
      >
        全选筛选结果
      </Button>
    ) : null,
    controls: !selectable ? null : (
      <>
        {selected.length > 0 ? (
          <div className={styles.batchActions} data-library-selection-count={selected.length}>
            <span role="status">已选 {selected.length} 项</span>
            {addToTask === undefined ? null : (
              <Button
                type="primary"
                size="small"
                icon={<ChatCircleDots size={16} />}
                loading={busy && pending === null}
                disabled={
                  busy || selected.length === 0 || selected.some((row) => row.status === 'cleaned')
                }
                onClick={() => void add()}
              >
                添加到任务
              </Button>
            )}
            <Button
              type="text"
              size="small"
              disabled={busy}
              onClick={() => {
                selectAllRef.current?.focus();
                setKeys([]);
              }}
            >
              清除选择
            </Button>
            {remove === undefined ? null : (
              <Button
                className={styles.batchDelete ?? ''}
                danger
                type="text"
                size="small"
                disabled={busy}
                onClick={() => {
                  // 不同快照可能对应同一工作区文件，只执行一次实际删除。
                  setPending([
                    ...new Map(
                      selected.map((row) => [`${row.workspaceId}\0${row.name}`, row]),
                    ).values(),
                  ]);
                  setErrors([]);
                }}
              >
                删除所选
              </Button>
            )}
          </div>
        ) : null}
        {addError === null ? null : (
          <Alert type="error" showIcon title="无法添加到任务" description={addError} />
        )}
        <AppModal
          open={pending !== null}
          title="删除所选文件"
          okText={errors.length === 0 ? '确认删除' : '重试失败项'}
          cancelText="取消"
          okButtonProps={{ danger: true }}
          confirmLoading={busy}
          closable={!busy}
          cancelButtonProps={{ disabled: busy }}
          mask={{ closable: !busy }}
          keyboard={!busy}
          onCancel={() => {
            if (!busy) {
              setPending(null);
            }
          }}
          onOk={() => void confirm()}
        >
          <p>确认删除 {pending?.length ?? 0} 个工作区文件？此操作无法撤销，历史快照仍会保留。</p>
          <ul className={styles.batchFiles}>
            {pending?.map((row) => (
              <li key={row.id}>
                {row.workspaceId} / {row.name}
              </li>
            ))}
          </ul>
          {errors.length === 0 ? null : (
            <Alert
              type="error"
              showIcon
              title="部分文件未能删除"
              description={
                <ul>
                  {errors.map((error, index) => (
                    <li key={index}>{error}</li>
                  ))}
                </ul>
              }
            />
          )}
        </AppModal>
      </>
    ),
  };
}
