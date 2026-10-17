import { Breadcrumb, Button } from 'antd';

import type { CloudFile } from './cloud-types.js';

export function CloudBreadcrumb(props: {
  readonly path: readonly CloudFile[];
  readonly onSelect: (index: number) => void;
}) {
  return (
    <Breadcrumb
      items={[
        {
          title: (
            <Button type="link" onClick={() => props.onSelect(-1)}>
              全部文件
            </Button>
          ),
        },
        ...props.path.map((folder, index) => ({
          title: (
            <Button type="link" key={folder.id} onClick={() => props.onSelect(index)}>
              {folder.name}
            </Button>
          ),
        })),
      ]}
    />
  );
}
