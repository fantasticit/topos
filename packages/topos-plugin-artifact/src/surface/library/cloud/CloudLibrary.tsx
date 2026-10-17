import { Alert, Button, Dropdown, Empty, Modal, Pagination, Spin, Table, Typography } from 'antd';
import type { MenuProps } from 'antd';
import { Folder, File } from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { LoginPane } from '../../collaboration/CollaborationPanels.js';
import { CloudFileToolbar } from './CloudFileToolbar.js';
import { CloudBreadcrumb } from './CloudBreadcrumb.js';
import { cloudColumns } from './cloud-columns.js';
import {
  encodeFile,
  downloadContent,
  isNameConflict,
  readableError,
  type CloudClient,
  type CloudFile,
  type CloudPage,
} from './cloud-types.js';
import {
  CloudConflictDialog,
  CloudMoveDialog,
  CloudNameDialog,
  CloudPreview,
  CloudVersionHistory,
} from './CloudFilePanels.js';
import styles from './cloud-library.module.css';

const EMPTY_PAGE: CloudPage = { items: [], total: 0, page: 1, pageSize: 50 };

function CloudFiles(props: {
  readonly client: CloudClient;
  readonly onDisconnect: () => void;
  readonly refreshKey: number;
}) {
  const { client } = props;
  const [path, setPath] = useState<readonly CloudFile[]>([]);
  const [page, setPage] = useState<CloudPage>(EMPTY_PAGE);
  const [pageNumber, setPageNumber] = useState(1);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [sort, setSort] = useState<'name' | 'modified' | 'size'>('modified');
  const [descending, setDescending] = useState(true);
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState<CloudFile | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const [nameDialog, setNameDialog] = useState<{
    kind: 'folder' | 'rename';
    file?: CloudFile;
  } | null>(null);
  const [moveFile, setMoveFile] = useState<CloudFile | null>(null);
  const [conflict, setConflict] = useState<{ file: globalThis.File; data: string } | null>(null);
  const ticket = useRef(0);
  const navigationGeneration = useRef(0);
  const parentId = path.at(-1)?.id ?? null;
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    const requested = ++ticket.current;
    setLoading(true);
    setError('');
    void client
      .callControl('collab.files.list', {
        parentId,
        query,
        kind,
        sort,
        descending,
        favoriteOnly,
        page: pageNumber,
        pageSize: 50,
      })
      .then((value) => {
        if (ticket.current === requested) {
          const next = value as CloudPage;
          if (pageNumber > 1 && next.items.length === 0) {
            setPageNumber(Math.max(1, Math.ceil(next.total / 50)));
          } else {
            setPage(next);
          }
        }
      })
      .catch((cause: unknown) => {
        if (ticket.current === requested) {
          setError(readableError(cause));
        }
      })
      .finally(() => {
        if (ticket.current === requested) {
          setLoading(false);
        }
      });
  }, [
    client,
    parentId,
    query,
    kind,
    sort,
    descending,
    favoriteOnly,
    pageNumber,
    revision,
    props.refreshKey,
  ]);
  const upload = async (
    file: globalThis.File,
    data: string,
    onConflict: 'error' | 'replace' | 'keepBoth',
  ) => {
    await props.client.callControl('collab.files.upload', {
      parentId,
      name: file.name,
      mediaType: file.type || 'application/octet-stream',
      data,
      onConflict,
    });
    refresh();
  };
  const chooseFile = async (file: globalThis.File) => {
    if (file.size > 8 * 1024 * 1024) {
      setError('文件超过 8 MB，请选择较小的文件后重试。');
      return;
    }
    setUploading(true);
    setError('');
    try {
      const data = await encodeFile(file);
      try {
        await upload(file, data, 'error');
      } catch (cause) {
        if (isNameConflict(cause)) {
          setConflict({ file, data });
        } else {
          throw cause;
        }
      }
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setUploading(false);
    }
  };
  const enterFolder = async (file: CloudFile) => {
    const generation = ++navigationGeneration.current;
    try {
      let nextPath = [...path, file];
      if (query !== '') {
        const ancestors: CloudFile[] = [];
        let parent = file.parentId;
        while (parent !== null) {
          const folder = (await props.client.callControl('collab.files.read', {
            id: parent,
          })) as CloudFile;
          if (generation !== navigationGeneration.current) {
            return;
          }
          ancestors.unshift(folder);
          parent = folder.parentId;
        }
        nextPath = [...ancestors, file];
      }
      if (generation !== navigationGeneration.current) {
        return;
      }
      setPath(nextPath);
      setQuery('');
      setPageNumber(1);
      setHistory(null);
    } catch (cause) {
      if (generation === navigationGeneration.current) {
        setError(readableError(cause));
      }
    }
  };
  const open = (file: CloudFile) => {
    if (file.kind === 'folder') {
      void enterFolder(file);
    } else {
      setPreview(file);
    }
  };
  const remove = (file: CloudFile) => {
    Modal.confirm({
      title: file.kind === 'folder' ? '删除文件夹' : '删除文件',
      content:
        file.kind === 'folder'
          ? '此文件夹及其中所有文件都会被删除，确定继续吗？'
          : '删除后将无法查看该文件及其历史版本。',
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        try {
          await props.client.callControl('collab.files.delete', { id: file.id });
          refresh();
        } catch (cause) {
          setError(readableError(cause));
        }
      },
    });
  };
  const actionMenu = (file: CloudFile): NonNullable<MenuProps['items']> => [
    { key: 'favorite', label: file.favorite ? '取消收藏' : '收藏' },
    { key: 'rename', label: '重命名' },
    { key: 'move', label: '移动到' },
    ...(file.kind === 'file'
      ? [
          { key: 'versions', label: '版本记录' },
          { key: 'download', label: '下载' },
        ]
      : []),
    { type: 'divider' },
    { key: 'delete', label: '删除', danger: true },
  ];
  const act = async (file: CloudFile, action: string) => {
    try {
      if (action === 'favorite') {
        await props.client.callControl('collab.files.update', {
          id: file.id,
          favorite: !file.favorite,
        });
        refresh();
      } else if (action === 'rename') {
        setNameDialog({ kind: 'rename', file });
      } else if (action === 'move') {
        setMoveFile(file);
      } else if (action === 'versions') {
        setHistory((current) => (current === file.id ? null : file.id));
      } else if (action === 'download') {
        const content = await props.client.callControl('collab.files.content', { id: file.id });
        downloadContent(content as Parameters<typeof downloadContent>[0]);
      } else if (action === 'delete') {
        remove(file);
      }
    } catch (cause) {
      setError(readableError(cause));
    }
  };
  const actions = (file: CloudFile) => (
    <Dropdown
      menu={{ items: actionMenu(file), onClick: ({ key }) => void act(file, key) }}
      trigger={['click']}
    >
      <Button size="small" aria-label={`${file.name}的操作`}>
        操作
      </Button>
    </Dropdown>
  );
  const columns = cloudColumns(open, actions);
  return (
    <section className={styles.cloud} aria-label="云端资料">
      <div className={styles.heading}>
        <Typography.Title level={3}>云端资料</Typography.Title>
        <Button
          onClick={() =>
            void props.client
              .callControl('collab.disconnect')
              .then(props.onDisconnect)
              .catch((cause: unknown) => setError(readableError(cause)))
          }
        >
          退出账号
        </Button>
      </div>
      <CloudBreadcrumb
        path={path}
        onSelect={(index) => {
          navigationGeneration.current += 1;
          setPath(path.slice(0, index + 1));
          setQuery('');
          setPageNumber(1);
        }}
      />
      <CloudFileToolbar
        uploading={uploading}
        query={query}
        kind={kind}
        sort={sort}
        descending={descending}
        favoriteOnly={favoriteOnly}
        view={view}
        onFile={(file) => void chooseFile(file)}
        onFolder={() => setNameDialog({ kind: 'folder' })}
        onQuery={(value) => {
          navigationGeneration.current += 1;
          setQuery(value);
          setPageNumber(1);
        }}
        onKind={(value) => {
          setKind(value);
          setPageNumber(1);
        }}
        onSort={(value) => {
          setSort(value);
          setPageNumber(1);
        }}
        onDescending={(value) => {
          setDescending(value);
          setPageNumber(1);
        }}
        onFavoriteOnly={(value) => {
          setFavoriteOnly(value);
          setPageNumber(1);
        }}
        onView={setView}
      />
      {error === '' ? null : (
        <Alert
          role="alert"
          type="error"
          showIcon
          title={error}
          action={
            <Button size="small" onClick={refresh}>
              重试
            </Button>
          }
        />
      )}
      <div className={styles.results}>
        {loading ? <Spin description="正在读取资料" /> : null}
        {!loading && error === '' && page.items.length === 0 ? (
          <Empty
            description={
              query === ''
                ? '当前文件夹暂无资料。您可以上传文件或新建文件夹。'
                : '没有找到匹配的资料，请调整搜索条件。'
            }
          />
        ) : null}
        {!loading && error === '' && view === 'list' && page.items.length > 0 ? (
          <Table
            className={styles.table ?? ''}
            rowKey="id"
            dataSource={[...page.items]}
            columns={columns}
            pagination={false}
            size="middle"
            scroll={{ x: 740 }}
            expandable={{
              expandedRowKeys: history === null ? [] : [history],
              showExpandColumn: false,
              expandedRowRender: (file) => (
                <CloudVersionHistory client={props.client} file={file} onChanged={refresh} />
              ),
            }}
          />
        ) : null}
        {!loading && error === '' && view === 'grid' && page.items.length > 0 ? (
          <div className={styles.grid}>
            {page.items.map((file) => (
              <div className={styles.tile} key={file.id}>
                <Button
                  type="text"
                  className={styles.tileName ?? ''}
                  onClick={() => open(file)}
                  title={file.name}
                >
                  {file.kind === 'folder' ? <Folder size={26} /> : <File size={26} />}
                  {file.name}
                </Button>
                {actions(file)}
                {history === file.id ? (
                  <CloudVersionHistory client={props.client} file={file} onChanged={refresh} />
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
      {error === '' && page.total > 50 ? (
        <Pagination
          current={pageNumber}
          pageSize={50}
          total={page.total}
          showSizeChanger={false}
          onChange={setPageNumber}
        />
      ) : null}
      <CloudPreview
        key={preview?.id ?? 'closed'}
        client={props.client}
        file={preview}
        onClose={() => setPreview(null)}
      />
      {nameDialog === null ? null : (
        <CloudNameDialog
          key={nameDialog.file?.id ?? 'folder'}
          title={nameDialog.kind === 'folder' ? '新建文件夹' : '重命名'}
          initialName={nameDialog.file?.name ?? ''}
          onCancel={() => setNameDialog(null)}
          onSubmit={async (name) => {
            if (nameDialog.kind === 'folder') {
              await props.client.callControl('collab.files.folder', { parentId, name });
            } else {
              await props.client.callControl('collab.files.update', {
                id: nameDialog.file?.id,
                name,
              });
            }
            refresh();
          }}
        />
      )}
      {moveFile === null ? null : (
        <CloudMoveDialog
          client={props.client}
          file={moveFile}
          onCancel={() => setMoveFile(null)}
          onMoved={refresh}
        />
      )}
      {conflict === null ? null : (
        <CloudConflictDialog
          name={conflict.file.name}
          onCancel={() => setConflict(null)}
          onChoose={(choice) => upload(conflict.file, conflict.data, choice)}
        />
      )}
    </section>
  );
}

export function CloudLibrary(props: {
  readonly client: CloudClient;
  readonly onBack: () => void;
  readonly onLogin?: () => void;
  readonly refreshKey?: number;
}) {
  const [connected, setConnected] = useState<boolean | null>(null);
  const onDisconnect = useCallback(() => setConnected(false), []);
  const authenticatedClient = useMemo<CloudClient>(
    () => ({
      async callControl(method, params) {
        try {
          return await props.client.callControl(method, params);
        } catch (cause) {
          const status = await props.client.callControl('collab.status').catch(() => null);
          if (status !== null && !(status as { connected: boolean }).connected) {
            setConnected(false);
          }
          throw cause;
        }
      },
    }),
    [props.client],
  );
  useEffect(() => {
    let active = true;
    void props.client
      .callControl('collab.status')
      .then((status) => {
        if (active) {
          setConnected((status as { connected: boolean }).connected);
        }
      })
      .catch(() => {
        if (active) {
          setConnected(false);
        }
      });
    return () => {
      active = false;
    };
  }, [props.client]);
  if (connected === null) {
    return <Spin description="正在连接资料服务" />;
  }
  if (!connected) {
    return (
      <LoginPane
        client={props.client}
        onConnected={() => {
          setConnected(true);
          props.onLogin?.();
        }}
        onBack={props.onBack}
      />
    );
  }
  return (
    <CloudFiles
      client={authenticatedClient}
      onDisconnect={onDisconnect}
      refreshKey={props.refreshKey ?? 0}
    />
  );
}
