import { Alert, Button, Select, Spin } from 'antd';
import { ArrowUp, ChevronRight, Folder } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import type { DirectoryListing } from '@/shared/lib/recipient.js';
import styles from './recipient-directory.module.css';

export function RecipientFolderPicker(props: {
  initial: string;
  browse: ((path?: string) => Promise<DirectoryListing>) | undefined;
  onSelect: (path: string) => void;
  onCancel: () => void;
}) {
  const { browse, initial } = props;
  const [listing, setListing] = useState<DirectoryListing>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const request = useRef({ sequence: 0 });
  const lastPath = useRef(props.initial);
  const load = useCallback(
    async (path?: string) => {
      const token = ++request.current.sequence;
      lastPath.current = path ?? '';
      setLoading(true);
      setError('');
      try {
        if (!browse) {
          throw new Error('当前后台服务不支持目录选择，请更新后台服务后重试。');
        }
        const result = await browse(path || undefined);
        if (token === request.current.sequence) {
          setListing(result);
        }
      } catch (reason) {
        if (token === request.current.sequence) {
          setError(String(reason));
        }
      } finally {
        if (token === request.current.sequence) {
          setLoading(false);
        }
      }
    },
    [browse],
  );
  useEffect(() => {
    const state = request.current;
    void load(initial);
    return () => {
      state.sequence++;
    };
  }, [load, initial]);
  return (
    <AppModal title="选择执行目录" open onCancel={props.onCancel} footer={null} width={520}>
      {listing ? (
        <>
          <Select
            className={styles.locations ?? ''}
            aria-label="目录位置"
            value={listing.path}
            options={[
              ...listing.locations,
              {
                path: listing.path,
                name: listing.path.split(/[\\/]/u).filter(Boolean).pop() || listing.path,
              },
            ]
              .filter(
                (item, index, items) =>
                  items.findIndex((other) => other.path === item.path) === index,
              )
              .map((item) => ({ value: item.path, label: item.name }))}
            onChange={(value) => void load(value)}
          />
          <div className={styles.currentPath} title={listing.path}>
            {listing.path}
          </div>
        </>
      ) : null}
      {error ? (
        <Alert
          type="error"
          showIcon
          title={error}
          action={
            <>
              <Button size="small" onClick={() => void load(lastPath.current)}>
                重试
              </Button>
              <Button size="small" onClick={() => void load()}>
                返回工作区
              </Button>
            </>
          }
        />
      ) : null}
      <Spin spinning={loading}>
        <div className={styles.folders}>
          {listing?.parent ? (
            <Button
              className={styles.folderRow ?? ''}
              type="text"
              block
              icon={<ArrowUp size={16} />}
              onClick={() => void load(listing.parent)}
            >
              上一级
            </Button>
          ) : null}
          {listing?.directories.map((directory) => (
            <Button
              className={styles.folderRow ?? ''}
              type="text"
              block
              key={directory.path}
              icon={<Folder size={17} />}
              onClick={() => void load(directory.path)}
            >
              <span>{directory.name}</span>
              <ChevronRight size={15} />
            </Button>
          ))}
          {listing && !loading && listing.directories.length === 0 ? (
            <div className={styles.empty}>此目录没有子文件夹</div>
          ) : null}
          {listing?.truncated ? (
            <div className={styles.empty}>目录较多，当前显示前 500 项。</div>
          ) : null}
        </div>
      </Spin>
      <div className={styles.pickerActions}>
        <Button onClick={props.onCancel}>取消</Button>
        <Button
          type="primary"
          disabled={loading || !listing || Boolean(error)}
          onClick={() => listing && props.onSelect(listing.path)}
        >
          选择此目录
        </Button>
      </div>
    </AppModal>
  );
}
