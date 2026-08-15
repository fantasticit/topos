import { useMemo, useState, type HTMLAttributes } from 'react';
import { Empty, Image, Input, Modal, Select, Table, Typography, type TableColumnsType } from 'antd';
import { Search, X } from 'lucide-react';

import type { LibraryRow } from './live-state.js';
import {
  bytesFromBase64,
  decodePreviewText,
  previewModeOf,
  type PreviewMode,
} from './library-preview.js';
import styles from './app-library.module.css';

const KINDS = ['document', 'image', 'archive', 'data', 'code', 'report', 'other'] as const;
const EMPTY_LIBRARY: readonly LibraryRow[] = [];
const KIND_OPTIONS = [
  { value: 'all', label: <span data-kind-option="">全部类型</span> },
  ...KINDS.map((kind) => ({ value: kind, label: <span data-kind-option={kind}>{kind}</span> })),
];
const LIBRARY_COLUMNS: TableColumnsType<LibraryRow> = [
  { title: '名称', dataIndex: 'name', key: 'name', ellipsis: true },
  { title: '类型', dataIndex: 'kind', key: 'kind', width: 120 },
  {
    title: '时间',
    dataIndex: 'createdAt',
    key: 'createdAt',
    width: 180,
    render: (value: number) => new Date(value).toISOString(),
  },
  { title: '大小', dataIndex: 'bytes', key: 'bytes', width: 96 },
];

export interface RetrievedPayload {
  readonly mediaType: string;
  readonly bytes: string;
}

export function LibraryPane(props: {
  items?: readonly LibraryRow[];
  onRetrieve?: (id: string) => Promise<RetrievedPayload | undefined>;
}) {
  const items = props.items ?? EMPTY_LIBRARY;
  const [kind, setKind] = useState('');
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<(RetrievedPayload & { id: string; name: string }) | null>(
    null,
  );
  const visible = useMemo(() => filterLibrary(items, kind, query), [items, kind, query]);
  const groups = useMemo(() => groupLibrary(visible), [visible]);
  return (
    <section data-view="library" className={styles.page}>
      <header>
        <Typography.Title level={3} className={styles.title ?? ''}>
          资料库
        </Typography.Title>
        <div className={styles.toolbar}>
          <div data-library-kind-filter="true">
            <Select
              value={kind === '' ? 'all' : kind}
              style={{ minWidth: 160 }}
              virtual={false}
              getPopupContainer={(node) => node.parentElement ?? document.body}
              onChange={(next) => {
                setKind(next === 'all' ? '' : next);
              }}
              options={KIND_OPTIONS}
            />
          </div>
          <div className={styles.search}>
            <Input
              allowClear
              prefix={<Search size={14} />}
              data-library-search="true"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
            />
          </div>
        </div>
      </header>
      <div
        className={styles.table}
        data-library-name="true"
        data-library-kind="true"
        data-library-time="true"
        data-library-size="true"
      >
        {groups.map((group, index) => (
          <section
            key={group.sessionId}
            data-library-group={group.sessionId}
            className={styles.group}
          >
            <Table<LibraryRow>
              size="small"
              pagination={false}
              showHeader={index === 0}
              rowKey="id"
              columns={LIBRARY_COLUMNS}
              dataSource={[...group.items]}
              onRow={(item) =>
                libraryRowProps(item, () => void openPreview(item, props.onRetrieve, setPreview))
              }
            />
          </section>
        ))}
      </div>
      {preview === null ? null : <PreviewOverlay item={preview} onClose={() => setPreview(null)} />}
    </section>
  );
}

type LibraryRowDom = HTMLAttributes<HTMLElement> & {
  'data-library-id': string;
  'data-library-status': 'cleaned' | 'available';
  'data-retrieve': 'blocked' | 'ok';
  'data-library-kind': string;
  'data-library-name': string;
  'data-library-size': string;
  'data-library-time': string;
};

function libraryRowProps(item: LibraryRow, onOpen: () => void): LibraryRowDom {
  const cleaned = item.status === 'cleaned';
  return {
    onClick: onOpen,
    'data-library-id': item.id,
    'data-library-status': cleaned ? 'cleaned' : 'available',
    'data-retrieve': cleaned ? 'blocked' : 'ok',
    'data-library-kind': item.kind,
    'data-library-name': item.name,
    'data-library-size': String(item.bytes),
    'data-library-time': String(item.createdAt),
  };
}

async function openPreview(
  item: LibraryRow,
  retrieve: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined,
  setPreview: (value: (RetrievedPayload & { id: string; name: string }) | null) => void,
): Promise<void> {
  if (item.status === 'cleaned') {
    return;
  }
  const payload = await retrieve?.(item.id);
  if (payload === undefined) {
    return;
  }
  setPreview({ ...payload, id: item.id, name: item.name });
}

function PreviewOverlay(props: {
  item: RetrievedPayload & { id: string; name: string };
  onClose: () => void;
}) {
  const mode = previewModeOf(props.item.mediaType);
  return (
    <Modal
      open
      centered
      footer={null}
      width={880}
      closeIcon={
        <span data-close-preview="true">
          <X size={16} />
        </span>
      }
      title={props.item.name}
      onCancel={props.onClose}
    >
      <div data-preview-overlay="true" data-preview-mode={mode} data-preview-id={props.item.id}>
        <PreviewBody item={props.item} mode={mode} />
      </div>
    </Modal>
  );
}

function PreviewBody(props: { item: RetrievedPayload; mode: PreviewMode }) {
  if (props.mode === 'image') {
    return (
      <Image
        data-preview-image="true"
        alt=""
        preview={false}
        src={`data:${props.item.mediaType};base64,${props.item.bytes}`}
      />
    );
  }
  if (props.mode === 'pdf') {
    return (
      <iframe
        data-preview-pdf="true"
        title="pdf"
        src={`data:application/pdf;base64,${props.item.bytes}`}
      />
    );
  }
  if (props.mode === 'text') {
    return (
      <Typography.Paragraph>
        <pre data-preview-text="true">{decodePreviewText(bytesFromBase64(props.item.bytes))}</pre>
      </Typography.Paragraph>
    );
  }
  return (
    <div data-preview-degraded="true">
      <Empty />
    </div>
  );
}

export function filterLibrary(
  items: readonly LibraryRow[],
  kind: string,
  query: string,
): readonly LibraryRow[] {
  const needle = query.trim().toLowerCase();
  return items.filter((item) => {
    if (kind !== '' && item.kind !== kind) {
      return false;
    }
    return needle === '' || item.name.toLowerCase().includes(needle);
  });
}

export function groupLibrary(
  items: readonly LibraryRow[],
): readonly { sessionId: string; items: readonly LibraryRow[] }[] {
  const order: string[] = [];
  const buckets = new Map<string, LibraryRow[]>();
  for (const item of items) {
    const sessionId = item.sessionId === '' ? 'ungrouped' : item.sessionId;
    const bucket = buckets.get(sessionId);
    if (bucket === undefined) {
      order.push(sessionId);
      buckets.set(sessionId, [item]);
    } else {
      bucket.push(item);
    }
  }
  return order.map((sessionId) => ({ sessionId, items: buckets.get(sessionId) ?? [] }));
}
