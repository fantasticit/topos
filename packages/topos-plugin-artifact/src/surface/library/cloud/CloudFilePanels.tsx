import {
  Alert,
  Button,
  Empty,
  Input,
  Modal,
  Pagination,
  Radio,
  Space,
  Spin,
  Typography,
} from 'antd';
import { useEffect, useState } from 'react';

import {
  bytesOf,
  downloadContent,
  fileDate,
  fileSize,
  readableError,
  type CloudClient,
  type CloudContent,
  type CloudFile,
  type CloudPage,
  type CloudVersion,
} from './cloud-types.js';
import styles from './cloud-library.module.css';

export function CloudVersionHistory(props: {
  readonly client: CloudClient;
  readonly file: CloudFile;
  readonly onChanged: () => void;
}) {
  const [versions, setVersions] = useState<readonly CloudVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void props.client
      .callControl('collab.files.versions', { id: props.file.id })
      .then((value) => {
        if (active) {
          setVersions(value as CloudVersion[]);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(readableError(cause));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [props.client, props.file.id]);
  const download = (version: number) => {
    void props.client
      .callControl('collab.files.content', { id: props.file.id, version })
      .then((value) => downloadContent(value as CloudContent))
      .catch((cause: unknown) => setError(readableError(cause)));
  };
  const restore = (version: number) => {
    Modal.confirm({
      title: '恢复文件版本',
      content: '恢复会生成新版本，现有历史仍可查看。',
      okText: '恢复为新版本',
      cancelText: '取消',
      onOk: async () => {
        try {
          await props.client.callControl('collab.files.restore', { id: props.file.id, version });
          const value = await props.client.callControl('collab.files.versions', {
            id: props.file.id,
          });
          setVersions(value as CloudVersion[]);
          props.onChanged();
        } catch (cause) {
          setError(readableError(cause));
        }
      },
    });
  };
  return (
    <section className={styles.history} aria-label={`${props.file.name}的版本记录`}>
      <Typography.Text strong>{props.file.name} · 版本记录</Typography.Text>
      {loading ? <Spin size="small" aria-label="正在读取版本记录" /> : null}
      {error === '' ? null : <Alert type="error" showIcon title={error} />}
      {versions.map((item) => (
        <div className={styles.version} key={item.version}>
          <span>
            版本 {item.version} · {fileDate(item.createdAt)} · {fileSize(item.size)}
          </span>
          <Space>
            <Button size="small" onClick={() => download(item.version)}>
              下载
            </Button>
            {item.version !== props.file.version ? (
              <Button size="small" onClick={() => restore(item.version)}>
                恢复为新版本
              </Button>
            ) : null}
          </Space>
        </div>
      ))}
    </section>
  );
}

export function CloudPreview(props: {
  readonly client: CloudClient;
  readonly file: CloudFile | null;
  readonly onClose: () => void;
}) {
  const [content, setContent] = useState<CloudContent | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (props.file === null) {
      return;
    }
    let active = true;
    void props.client
      .callControl('collab.files.content', { id: props.file.id })
      .then((value) => {
        if (active) {
          setContent(value as CloudContent);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(readableError(cause));
        }
      });
    return () => {
      active = false;
      setContent(null);
      setError('');
    };
  }, [props.client, props.file]);
  let body = <Spin description="正在打开文件" />;
  if (error !== '') {
    body = <Alert type="error" showIcon title={error} />;
  }
  if (content !== null) {
    if (/^image\/(?:png|jpeg|gif|webp|avif|svg\+xml)$/u.test(content.mediaType)) {
      body = (
        <img
          className={styles.previewImage}
          src={`data:${content.mediaType};base64,${content.data}`}
          alt={content.name}
        />
      );
    } else if (
      content.mediaType.startsWith('text/') ||
      /(?:json|xml|javascript)/u.test(content.mediaType)
    ) {
      body = (
        <pre className={styles.previewText}>{new TextDecoder().decode(bytesOf(content.data))}</pre>
      );
    } else {
      body = <Empty description="此格式暂不支持预览，您可以下载文件查看。" />;
    }
  }
  return (
    <Modal
      open={props.file !== null}
      onCancel={props.onClose}
      title={props.file?.name}
      width="min(900px, 92vw)"
      footer={
        content === null ? null : <Button onClick={() => downloadContent(content)}>下载文件</Button>
      }
      destroyOnHidden
    >
      <div className={styles.preview}>{body}</div>
    </Modal>
  );
}

export function CloudNameDialog(props: {
  readonly title: string;
  readonly initialName: string;
  readonly onCancel: () => void;
  readonly onSubmit: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(props.initialName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await props.onSubmit(name.trim());
      props.onCancel();
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title={props.title}
      okText="保存"
      okButtonProps={{ disabled: name.trim() === '', loading: busy }}
      onOk={() => void submit()}
      onCancel={props.onCancel}
    >
      <Input
        autoFocus
        aria-label="名称"
        value={name}
        maxLength={255}
        onChange={(event) => setName(event.target.value)}
        onPressEnter={() => void submit()}
      />
      {error === '' ? null : (
        <Alert className={styles.dialogError ?? ''} type="error" showIcon title={error} />
      )}
    </Modal>
  );
}

export function CloudConflictDialog(props: {
  readonly name: string;
  readonly onCancel: () => void;
  readonly onChoose: (choice: 'replace' | 'keepBoth') => Promise<void>;
}) {
  const [choice, setChoice] = useState<'replace' | 'keepBoth'>('keepBoth');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal
      open
      title="文件名已存在"
      okText="继续上传"
      okButtonProps={{ loading: busy }}
      onCancel={props.onCancel}
      onOk={() => {
        setBusy(true);
        void props
          .onChoose(choice)
          .then(props.onCancel)
          .catch((cause: unknown) => setError(readableError(cause)))
          .finally(() => setBusy(false));
      }}
    >
      <p>“{props.name}”已存在于当前文件夹。请选择处理方式。</p>
      <Radio.Group
        value={choice}
        onChange={(event) => setChoice(event.target.value as 'replace' | 'keepBoth')}
        options={[
          { value: 'keepBoth', label: '保留两个文件' },
          { value: 'replace', label: '替换并保留旧版本' },
        ]}
      />
      {error === '' ? null : (
        <Alert className={styles.dialogError ?? ''} type="error" showIcon title={error} />
      )}
    </Modal>
  );
}

export function CloudMoveDialog(props: {
  readonly client: CloudClient;
  readonly file: CloudFile;
  readonly onCancel: () => void;
  readonly onMoved: () => void;
}) {
  const [path, setPath] = useState<readonly CloudFile[]>([]);
  const [folders, setFolders] = useState<readonly CloudFile[]>([]);
  const [folderPage, setFolderPage] = useState(1);
  const [folderTotal, setFolderTotal] = useState(0);
  const [error, setError] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const target = path.at(-1)?.id ?? null;
  const navigate = (nextPath: readonly CloudFile[]) => {
    if ((nextPath.at(-1)?.id ?? null) === target && folderPage === 1) {
      return;
    }
    setError('');
    setLoadFailed(false);
    setLoading(true);
    setPath(nextPath);
    setFolderPage(1);
  };
  useEffect(() => {
    let active = true;
    setError('');
    setLoadFailed(false);
    void props.client
      .callControl('collab.files.list', {
        parentId: target,
        kind: 'folder',
        page: folderPage,
        pageSize: 100,
      })
      .then((value) => {
        if (active) {
          setFolders((value as CloudPage).items);
          setFolderTotal((value as CloudPage).total);
          setLoadFailed(false);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setFolders([]);
          setFolderTotal(0);
          setLoadFailed(true);
          setError(readableError(cause));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [props.client, target, folderPage, revision]);
  const move = async () => {
    setBusy(true);
    setError('');
    try {
      await props.client.callControl('collab.files.update', {
        id: props.file.id,
        parentId: target,
      });
      props.onMoved();
      props.onCancel();
    } catch (cause) {
      setLoadFailed(false);
      setError(readableError(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title={`移动“${props.file.name}”`}
      okText="移动到此处"
      okButtonProps={{
        loading: busy,
        disabled: target === props.file.id || target === props.file.parentId,
      }}
      onOk={() => void move()}
      onCancel={props.onCancel}
    >
      <Space wrap>
        <Button onClick={() => navigate([])}>全部文件</Button>
        {path.map((folder, index) => (
          <Button key={folder.id} onClick={() => navigate(path.slice(0, index + 1))}>
            {folder.name}
          </Button>
        ))}
      </Space>
      <div className={styles.folderPicker}>
        {loading ? <Spin description="正在读取文件夹" /> : null}
        {loading
          ? null
          : folders
              .filter((folder) => folder.id !== props.file.id)
              .map((folder) => (
                <Button key={folder.id} block onClick={() => navigate([...path, folder])}>
                  {folder.name}
                </Button>
              ))}
      </div>
      {!loading && folderTotal > 100 ? (
        <Pagination
          current={folderPage}
          pageSize={100}
          total={folderTotal}
          showSizeChanger={false}
          onChange={(value) => {
            setFolders([]);
            setLoading(true);
            setFolderPage(value);
          }}
        />
      ) : null}
      {error === '' ? null : (
        <Alert
          type="error"
          showIcon
          title={error}
          action={
            loadFailed ? (
              <Button
                size="small"
                onClick={() => {
                  setLoading(true);
                  setRevision((value) => value + 1);
                }}
              >
                重试
              </Button>
            ) : undefined
          }
        />
      )}
    </Modal>
  );
}
