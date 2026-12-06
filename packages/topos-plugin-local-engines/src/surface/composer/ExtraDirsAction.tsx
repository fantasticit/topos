/**
 * 输入框工具条「附加目录」（E8 / U16）：选中本机程序时出现（清单 `composerVisibility: addressed`）。
 * 没有目录时只显示图标，有目录时带数量；点开是一张弹层：目录行（行尾 × 移除）、「添加目录…」打开系统
 * 文件夹选择、一句授权范围说明。失效目录标出并说明本轮已跳过，不静默。
 *
 * 有会话读写这条会话的清单，没有会话（新任务）读写该工作区的草稿——第一次发送时由插件收进会话。
 * 这一轮还在跑时只读：× 与「添加目录…」都禁用（清单改了也要下一轮才生效，跑到一半改容易误解）。
 */
import { FolderPlus, Plus, Warning, X } from '@phosphor-icons/react';
import { Button } from '@topos/ui/controls.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { Popover } from 'antd';
import { useCallback, useEffect, useState } from 'react';

import { callExtraDirs, type ExtraDirRow, type ExtraDirsTarget } from '../data/extra-dirs.js';
import { useConversation, useWorkspaceId } from '../shared/hooks.js';
import styles from './extra-dirs.module.css';

/** 已批文字（copy.md T098–T103）。 */
const TITLE = '附加目录';
const REMOVE = '移除此目录';
const ADD = '添加目录…';
const NOTE = '本机程序可读写这些目录，当前权限档位同样适用。';
const EMPTY = '仅使用工作区目录。';
const SKIPPED = '该目录不存在或无法访问，本轮已跳过。';

function settled(phase: string | undefined): boolean {
  return phase === undefined || phase === 'idle' || phase === 'error';
}

function errorText(error: unknown): string | undefined {
  return error instanceof Error && error.message !== '' ? error.message : undefined;
}

function useExtraDirs(client: PluginSurfaceClient, refresh: number) {
  const conversation = useConversation(client);
  const workspaceId = useWorkspaceId(client, refresh);
  const target: ExtraDirsTarget | undefined =
    conversation === undefined || workspaceId === undefined
      ? undefined
      : { workspaceId, ...(conversation === null ? {} : { sessionId: conversation.sessionId }) };
  const key = target === undefined ? undefined : JSON.stringify(target);
  const [dirs, setDirs] = useState<readonly ExtraDirRow[]>([]);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (key === undefined) {
      return undefined;
    }
    let live = true;
    void callExtraDirs(client, 'list', JSON.parse(key) as ExtraDirsTarget).then(
      (next) => live && setDirs(next),
      () => live && setDirs([]),
    );
    return () => {
      live = false;
    };
  }, [client, key, refresh]);
  const run = useCallback(
    async (step: (at: ExtraDirsTarget) => Promise<readonly ExtraDirRow[] | undefined>) => {
      if (key === undefined) {
        return;
      }
      setError(undefined);
      try {
        const next = await step(JSON.parse(key) as ExtraDirsTarget);
        if (next !== undefined) {
          setDirs(next);
        }
      } catch (failure) {
        setError(errorText(failure));
      }
    },
    [key],
  );
  return {
    dirs,
    error,
    ready: target !== undefined,
    locked: !settled(conversation?.phase),
    add: () =>
      run(async (at) => {
        const picked = (await client.call('folder.pick')) as { path?: unknown } | null;
        // 系统选择窗口取消：清单不变。
        return typeof picked?.path === 'string'
          ? callExtraDirs(client, 'add', at, picked.path)
          : undefined;
      }),
    remove: (path: string) => run((at) => callExtraDirs(client, 'remove', at, path)),
  };
}

function DirRow(props: {
  readonly dir: ExtraDirRow;
  readonly locked: boolean;
  readonly onRemove: () => void;
}) {
  const missing = !props.dir.available;
  return (
    <li className={styles.row} data-extra-dir={props.dir.path} data-missing={String(missing)}>
      <div className={styles.rowMain}>
        {missing ? <Warning className={styles.missingIcon} size={14} aria-hidden="true" /> : null}
        <span className={styles.path} title={props.dir.path}>
          {props.dir.path}
        </span>
        <Button
          type="text"
          size="small"
          aria-label={REMOVE}
          data-extra-dir-remove="true"
          disabled={props.locked}
          icon={<X size={14} />}
          onClick={props.onRemove}
        />
      </div>
      {missing ? <div className={styles.missingNote}>{SKIPPED}</div> : null}
    </li>
  );
}

function Panel(props: { readonly state: ReturnType<typeof useExtraDirs> }) {
  const { dirs, locked, error } = props.state;
  return (
    <div className={styles.panel} data-extra-dirs-panel="true" data-locked={String(locked)}>
      <div className={styles.title}>{TITLE}</div>
      {dirs.length === 0 ? (
        <p className={styles.empty} data-extra-dirs-empty="true">
          {EMPTY}
        </p>
      ) : (
        <ul className={styles.list}>
          {dirs.map((dir) => (
            <DirRow
              key={dir.path}
              dir={dir}
              locked={locked}
              onRemove={() => void props.state.remove(dir.path)}
            />
          ))}
        </ul>
      )}
      <div className={styles.divider} />
      <Button
        type="text"
        block
        className={styles.add ?? ''}
        data-extra-dirs-add="true"
        disabled={locked || !props.state.ready}
        icon={<Plus size={14} />}
        onClick={() => void props.state.add()}
      >
        {ADD}
      </Button>
      {error === undefined ? null : (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <p className={styles.note}>{NOTE}</p>
    </div>
  );
}

export function ExtraDirsAction(props: { readonly client: PluginSurfaceClient }) {
  const [open, setOpen] = useState(false);
  // 每次打开重读一遍：失效状态与别处的改动都以打开那一刻为准。
  const [refresh, setRefresh] = useState(0);
  const state = useExtraDirs(props.client, refresh);
  const count = state.dirs.length;
  return (
    <Popover
      trigger="click"
      placement="topLeft"
      rootClassName={styles.popover ?? ''}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setRefresh((value) => value + 1);
        }
      }}
      content={<Panel state={state} />}
    >
      <Button
        type="text"
        size="small"
        className={styles.trigger ?? ''}
        aria-label={count === 0 ? TITLE : `${TITLE} ${String(count)}`}
        aria-expanded={open}
        data-extra-dirs-trigger="true"
        data-count={String(count)}
        icon={<FolderPlus size={16} />}
      >
        {count === 0 ? null : `${TITLE} ${String(count)}`}
      </Button>
    </Popover>
  );
}
