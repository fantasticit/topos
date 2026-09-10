import { Button, type TableColumnsType, Tooltip } from 'antd';
import {
  File,
  FileArchive,
  FileCode2,
  FileImage,
  FileJson2,
  FileSpreadsheet,
  FileText,
  Folder,
  Presentation,
  Sparkles,
} from 'lucide-react';

import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { humanBytes } from '@/shared/lib/human-bytes.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import { DeleteFileButton } from '@/shared/ui/DeleteFileButton.js';
import { MentionText } from '@/shared/ui/MentionText.js';
import { fileVisualKindOf } from '../model/library-hierarchy.js';
import {
  isDirectoryNode,
  isLibraryGroupNode,
  type LibraryTreeNode,
} from '../model/library-tree.js';
import styles from './app-library.module.css';

export const KIND_LABELS: Readonly<Record<string, string>> = {
  directory: '文件夹',
  document: '文档',
  image: '图片',
  archive: '压缩包',
  data: '数据',
  code: '代码',
  report: '报告',
  other: '其他',
};

const LIBRARY_COLUMNS: TableColumnsType<LibraryTreeNode> = [
  {
    title: '名称',
    dataIndex: 'name',
    key: 'name',
    ellipsis: true,
    width: 210,
    render: (value: string, item: LibraryTreeNode) => <LibraryNodeName value={value} item={item} />,
  },
  {
    title: '类型',
    dataIndex: 'kind',
    key: 'kind',
    width: 76,
    render: (value: string, item) =>
      isLibraryGroupNode(item) ? null : (KIND_LABELS[value] ?? value),
  },
  {
    title: '时间',
    dataIndex: 'createdAt',
    key: 'createdAt',
    width: 122,
    render: (value: number, item) =>
      isLibraryGroupNode(item) ? null : (
        <span data-library-time-format="short">{formatLibraryTime(value)}</span>
      ),
  },
  {
    title: '大小',
    dataIndex: 'bytes',
    key: 'bytes',
    width: 70,
    render: (value: string, item) =>
      isLibraryGroupNode(item) ? null : <span data-library-bytes={value}>{humanBytes(value)}</span>,
  },
];

export function columnsWith(
  onReveal: ((id: string) => Promise<void>) | undefined,
  onDelete: ((item: LibraryRow) => Promise<void>) | undefined,
): TableColumnsType<LibraryTreeNode> {
  if (onReveal === undefined && onDelete === undefined) {
    return LIBRARY_COLUMNS;
  }
  return [
    ...LIBRARY_COLUMNS,
    {
      title: '',
      key: 'reveal',
      width: 130,
      render: (_value: unknown, item: LibraryTreeNode) =>
        isLibraryGroupNode(item) || isDirectoryNode(item) ? null : (
          <span className={styles.rowActions}>
            {onReveal === undefined ? null : (
              <Button
                type="link"
                size="small"
                data-library-reveal={item.id}
                onClick={(event) => {
                  event.stopPropagation();
                  void onReveal(item.id);
                }}
              >
                打开位置
              </Button>
            )}
            {onDelete === undefined ||
            item.canDeleteFile === false ||
            item.workspaceId === undefined ? null : (
              <DeleteFileButton
                name={item.name}
                workspace={item.workspaceId}
                keepsSnapshot
                onDelete={() => onDelete(item)}
              />
            )}
          </span>
        ),
    },
  ];
}

/**
 * 名称那一格。
 *
 * **按任务分组的那一层，名字是会话标题原样抄下来的**（`library-hierarchy.ts` 拿
 * `session.preview`），因此它可能带着 `@agent{claude|Claude Code}` 这种引用。直接摆
 * 原文的下场是用户在文件树上读到内部记法——`rules/user-facing-copy.md` 禁令一。
 *
 * 画芯片走 `MentionText`，**与转录、输入区、归档列表、命令面板同一枚**；只吃字符串的
 * 两个口子（读屏名与悬浮提示）走 `mentionPlainText`。这两处此前把整段原文抄了两遍：
 * 名字被截断时，悬浮提示是唯一能看全的地方，而它当时展开的正是那串花括号。
 *
 * `data-library-row-name` **仍是原文**：它是这一行的身份（选中、断言、去重都靠它），
 * 不上屏、也不进读屏。
 */
function LibraryNodeName(props: { readonly value: string; readonly item: LibraryTreeNode }) {
  const { item, value } = props;
  const spoken = mentionPlainText(value);
  return (
    <span
      className={styles.name}
      data-library-row-name={value}
      data-library-node={item.nodeType ?? (isDirectoryNode(item) ? 'directory' : 'file')}
    >
      <LibraryNodeIcon item={item} />
      <Tooltip title={spoken} placement="topLeft">
        <span className={styles.nameText} tabIndex={0} aria-label={spoken}>
          <MentionText text={value} />
        </span>
      </Tooltip>
      {isLibraryGroupNode(item) ? (
        <span className={styles.groupCount}>{item.children?.length ?? 0}</span>
      ) : null}
      {item.delivered === false ? <span className={styles.gone}>交付目录中已不存在</span> : null}
    </span>
  );
}

function LibraryNodeIcon(props: { readonly item: LibraryTreeNode }) {
  if (props.item.nodeType === 'workspace') {
    return <Folder size={16} aria-hidden />;
  }
  if (props.item.nodeType === 'task') {
    return <Sparkles size={15} aria-hidden />;
  }
  if (isDirectoryNode(props.item)) {
    return <Folder size={14} aria-hidden />;
  }
  const kind = fileVisualKindOf(props.item.name);
  const Icon = {
    document: FileText,
    code: FileCode2,
    spreadsheet: FileSpreadsheet,
    presentation: Presentation,
    image: FileImage,
    archive: FileArchive,
    data: FileJson2,
    file: File,
  }[kind];
  return <Icon size={15} aria-hidden data-file-icon={kind} className={styles.fileIcon ?? ''} />;
}

export function formatLibraryTime(value: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' }).format(
    new Date(value),
  );
}
