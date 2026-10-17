import { File, Folder, Star } from '@phosphor-icons/react';
import { Button, Space, type TableColumnsType } from 'antd';
import type { ReactNode } from 'react';

import { fileDate, fileSize, fileType, type CloudFile } from './cloud-types.js';
import styles from './cloud-library.module.css';

export function cloudColumns(
  open: (file: CloudFile) => void,
  actions: (file: CloudFile) => ReactNode,
): TableColumnsType<CloudFile> {
  return [
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      render: (_: string, file: CloudFile) => (
        <Space>
          <span aria-hidden="true">
            {file.kind === 'folder' ? <Folder size={18} /> : <File size={18} />}
          </span>
          <Button
            type="link"
            className={styles.fileName ?? ''}
            title={file.name}
            onClick={() => open(file)}
          >
            {file.name}
          </Button>
          {file.favorite ? <Star size={14} weight="fill" aria-label="已收藏" /> : null}
        </Space>
      ),
    },
    {
      title: '类型',
      key: 'kind',
      width: 100,
      render: (_: unknown, file: CloudFile) => fileType(file),
    },
    {
      title: '修改时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 150,
      render: (value: number) => fileDate(value),
    },
    {
      title: '大小',
      dataIndex: 'size',
      key: 'size',
      width: 96,
      render: (value: number, file: CloudFile) => (file.kind === 'folder' ? '—' : fileSize(value)),
    },
    {
      title: '操作',
      key: 'action',
      width: 92,
      render: (_: unknown, file: CloudFile) => actions(file),
    },
  ];
}
