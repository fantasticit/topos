import { memo } from 'react';
import { type TableColumnsType, Tooltip } from 'antd';
import { Button } from '@topos/ui/controls.js';
import {
  File,
  FileCode,
  FileImage,
  FileText,
  FileXls,
  FileZip,
  Folder,
  FolderOpen,
  Presentation,
  ChatCircle,
} from '@phosphor-icons/react';

import type { LibraryRow } from '../model/library-row.js';
import { humanBytes } from '@topos/ui/shared/lib/human-bytes.js';
import { mentionPlainText } from '@topos/ui/shared/lib/mention.js';
import { FileActionsButton } from '@topos/ui/shared/ui/FileActionsButton.js';
import { MentionText } from '@topos/ui/shared/ui/MentionText.js';
import { fileVisualKindOf } from '../model/library-hierarchy.js';
import { NAME_COLUMN_WIDTH } from './library-column-resize.js';
import {
  isDirectoryNode,
  isLibraryGroupNode,
  type LibraryTreeNode,
} from '../model/library-tree.js';
import styles from './app-library.module.css';
import { formatLibraryTime, KIND_LABELS } from './library-labels.js';

export { formatLibraryTime, KIND_LABELS };

const LIBRARY_COLUMNS: TableColumnsType<LibraryTreeNode> = [
  {
    title: '名称',
    dataIndex: 'name',
    key: 'name',
    ellipsis: true,
    width: NAME_COLUMN_WIDTH,
    render: (value: string, item: LibraryTreeNode) => <LibraryNodeName value={value} item={item} />,
  },
  {
    title: '类型',
    dataIndex: 'kind',
    key: 'kind',
    width: 76,
    className: styles.metadataCell ?? '',
    ellipsis: true,
    render: (value: string, item) =>
      isLibraryGroupNode(item) ? null : (KIND_LABELS[value] ?? value),
  },
  {
    title: '时间',
    dataIndex: 'createdAt',
    key: 'createdAt',
    width: 128,
    className: styles.metadataCell ?? '',
    ellipsis: true,
    render: (value: number, item) =>
      isLibraryGroupNode(item) ? null : (
        <span data-library-time-format="short">{formatLibraryTime(value)}</span>
      ),
  },
  {
    title: '大小',
    dataIndex: 'bytes',
    key: 'bytes',
    width: 76,
    align: 'right',
    className: styles.metadataCell ?? '',
    ellipsis: true,
    render: (value: string, item) =>
      isLibraryGroupNode(item) ? null : <span data-library-bytes={value}>{humanBytes(value)}</span>,
  },
];

export function columnsWith(
  onReveal: ((id: string, workspaceId: string | undefined) => Promise<void>) | undefined,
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
      // 两枚图标按钮的宽度。文字按钮时代这里是 130，那多出来的四十来像素是给「打开位置」那四个字留的。
      width: 82,
      align: 'right',
      render: (_value: unknown, item: LibraryTreeNode) =>
        isLibraryGroupNode(item) || isDirectoryNode(item) ? null : (
          <span className={styles.rowActions}>
            {onReveal === undefined ? null : (
              /*
               * **图标，不是文字按钮。**
               *
               * 一行里前四格是数据，第五格若再摆一句文字，它会和文件名争同一档权重
               * ——一屏五十行就是五十个多余的锚点（`ux-design-principles` §1.1）。
               *
               * **图标挑的是「打开所在文件夹」那一枚**（`FolderOpen`），不是泛指
               * "往外打开"的那一枚：这个动作的结果是系统文件管理器里选中这个文件，
               * 不是在别的应用里打开它。
               *
               * **名字与提示都要有**：读屏听不见形状，认不出这枚图标的人也猜不出它
               * 做什么。名字挂在按钮自己身上（挂到里面的 `svg` 上，焦点落在按钮时
               * 仍然只报"按钮"）。
               */
              <Tooltip title="在文件管理器中打开" placement="top">
                <Button
                  type="text"
                  size="small"
                  aria-label="打开文件位置"
                  icon={<FolderOpen size={15} />}
                  data-library-reveal={item.id}
                  onClick={(event) => {
                    event.stopPropagation();
                    // 出处随行走：这一页列着所有工作区的产物，宿主按它取工作区。
                    void onReveal(item.id, item.workspaceId);
                  }}
                />
              </Tooltip>
            )}
            {onDelete === undefined ||
            item.canDeleteFile === false ||
            item.workspaceId === undefined ? null : (
              <FileActionsButton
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
 * 原文的下场是用户在文件树上读到内部记法——`control/rules/user-facing-copy.md` 禁令一。
 *
 * 画芯片走 `MentionText`，**与转录、输入区、归档列表、命令面板同一枚**；只吃字符串的
 * 两个口子（读屏名与悬浮提示）走 `mentionPlainText`。这两处此前把整段原文抄了两遍：
 * 名字被截断时，悬浮提示是唯一能看全的地方，而它当时展开的正是那串花括号。
 *
 * `data-library-row-name` **仍是原文**：它是这一行的身份（选中、断言、去重都靠它），
 * 不上屏、也不进读屏。
 *
 * **`memo` 过**：表格随页面重渲时每一格都会重画，而这一格要解析一遍引用、挂一个提示
 * 气泡。节点来自按页记住的那棵树，身份稳定。
 */
const LibraryNodeName = memo(function LibraryNodeName(props: {
  readonly value: string;
  readonly item: LibraryTreeNode;
}) {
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
      {item.delivered === false ? <span className={styles.gone}>源文件已不存在</span> : null}
    </span>
  );
});

function LibraryNodeIcon(props: { readonly item: LibraryTreeNode }) {
  if (props.item.nodeType === 'workspace') {
    return <Folder size={16} aria-hidden />;
  }
  if (props.item.nodeType === 'task') {
    return <ChatCircle size={15} aria-hidden />;
  }
  if (isDirectoryNode(props.item)) {
    return <Folder size={14} aria-hidden />;
  }
  const kind = fileVisualKindOf(props.item.name);
  const Icon = {
    document: FileText,
    code: FileCode,
    spreadsheet: FileXls,
    presentation: Presentation,
    image: FileImage,
    archive: FileZip,
    data: FileCode,
    file: File,
  }[kind];
  return <Icon size={15} aria-hidden data-file-icon={kind} className={styles.fileIcon ?? ''} />;
}
