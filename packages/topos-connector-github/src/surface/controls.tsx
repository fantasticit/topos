import {
  ArrowsClockwise,
  CaretDown,
  CaretLeft,
  CaretRight,
  Circle,
  CircleDashed,
  FolderSimple,
  GitMerge,
  GithubLogo,
  GitPullRequest,
  WarningCircle,
  XCircle,
} from '@phosphor-icons/react';
import { Dropdown, Tooltip } from 'antd';
import { Button } from '@topos/ui/controls.js';
import type { ComponentProps, ReactNode } from 'react';

import type { ItemKind } from '../reader.js';
import type { Repository } from './client.js';

export function IconButton({
  label,
  ...props
}: ComponentProps<typeof Button> & { readonly label: string }) {
  return (
    <Tooltip title={label}>
      <Button type="text" aria-label={label} {...props} />
    </Tooltip>
  );
}

export function RepositoryMenu(props: {
  readonly repository: Repository | undefined;
  readonly busy: boolean;
  readonly select: (repo?: string) => void;
}) {
  const { repository, busy, select } = props;
  const repos = repository?.repos ?? [];
  const menu = [
    ...repos.map((repo) => ({ key: repo, label: repo, icon: <GithubLogo size={16} /> })),
    ...(repos.length ? [{ type: 'divider' as const }] : []),
    { key: 'folder', label: '选择本地仓库…', icon: <FolderSimple size={16} /> },
  ];
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: menu,
        selectedKeys: repository?.selected ? [repository.selected] : [],
        selectable: true,
        onClick: ({ key }) => select(key === 'folder' ? undefined : key),
      }}
    >
      <Button
        type="text"
        className="repo-button"
        disabled={busy}
        icon={<GithubLogo size={18} weight="fill" />}
      >
        <span>{repository?.selected ?? (repository ? '选择仓库' : '仓库')}</span>
        <CaretDown size={12} aria-hidden />
      </Button>
    </Dropdown>
  );
}

export function SyncStatus({
  children,
  failed = false,
}: {
  readonly children: ReactNode;
  readonly failed?: boolean;
}) {
  const Icon = failed ? WarningCircle : ArrowsClockwise;
  return (
    <span className="sync" role="status">
      <Icon size={14} aria-hidden />
      {children}
    </span>
  );
}

export function Pagination(props: {
  readonly page: number;
  readonly more: boolean;
  readonly move: (page: number) => void;
}) {
  const { page, more, move } = props;
  return (
    <nav className="pagination" aria-label="列表分页">
      <IconButton
        label="上一页"
        disabled={page === 1}
        icon={<CaretLeft size={16} />}
        onClick={() => move(page - 1)}
      />
      <span>
        第 <b>{page}</b> 页
      </span>
      <IconButton
        label="下一页"
        disabled={!more}
        icon={<CaretRight size={16} />}
        onClick={() => move(page + 1)}
      />
    </nav>
  );
}

export function itemStatus(state: string, kind: ItemKind) {
  switch (state) {
    case 'closed':
      return { Icon: XCircle, label: '已关闭' };
    case 'merged':
      return { Icon: GitMerge, label: '已合并' };
    case 'draft':
      return { Icon: CircleDashed, label: '草稿' };
    default:
      return { Icon: kind === 'pulls' ? GitPullRequest : Circle, label: '未关闭' };
  }
}
