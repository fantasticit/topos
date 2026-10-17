import { Button, Checkbox, Input, Segmented, Select, Upload } from 'antd';

import styles from './cloud-library.module.css';

export function CloudFileToolbar(props: {
  readonly uploading: boolean;
  readonly query: string;
  readonly kind: string;
  readonly sort: 'name' | 'modified' | 'size';
  readonly descending: boolean;
  readonly favoriteOnly: boolean;
  readonly view: 'list' | 'grid';
  readonly onFile: (file: File) => void;
  readonly onFolder: () => void;
  readonly onQuery: (query: string) => void;
  readonly onKind: (kind: string) => void;
  readonly onSort: (sort: 'name' | 'modified' | 'size') => void;
  readonly onDescending: (descending: boolean) => void;
  readonly onFavoriteOnly: (favoriteOnly: boolean) => void;
  readonly onView: (view: 'list' | 'grid') => void;
}) {
  return (
    <div className={styles.toolbar}>
      <Upload
        showUploadList={false}
        beforeUpload={(file) => {
          props.onFile(file);
          return false;
        }}
      >
        <Button type="primary" loading={props.uploading}>
          上传文件
        </Button>
      </Upload>
      <Button onClick={props.onFolder}>新建文件夹</Button>
      <Input.Search
        className={styles.search ?? ''}
        aria-label="搜索云端资料"
        placeholder="搜索当前账号的资料"
        allowClear
        value={props.query}
        onChange={(event) => props.onQuery(event.target.value)}
      />
      <Select
        aria-label="文件类型"
        value={props.kind}
        onChange={props.onKind}
        options={[
          { value: '', label: '全部类型' },
          { value: 'file', label: '文件' },
          { value: 'folder', label: '文件夹' },
        ]}
      />
      <Select
        aria-label="排序方式"
        value={props.sort}
        onChange={props.onSort}
        options={[
          { value: 'modified', label: '最近修改' },
          { value: 'name', label: '名称' },
          { value: 'size', label: '大小' },
        ]}
      />
      <Button aria-label="切换排序方向" onClick={() => props.onDescending(!props.descending)}>
        {props.descending ? '降序' : '升序'}
      </Button>
      <Checkbox
        checked={props.favoriteOnly}
        onChange={(event) => props.onFavoriteOnly(event.target.checked)}
      >
        只看收藏
      </Checkbox>
      <Segmented
        aria-label="展示方式"
        value={props.view}
        onChange={(value) => props.onView(value as 'list' | 'grid')}
        options={[
          { value: 'list', label: '列表' },
          { value: 'grid', label: '网格' },
        ]}
      />
    </div>
  );
}
