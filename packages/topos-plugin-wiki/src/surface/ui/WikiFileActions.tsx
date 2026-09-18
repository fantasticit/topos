import { FileActionsButton } from '@topos/ui/shared/ui/FileActionsButton.js';
import type { WikiPort } from '../application/use-wiki.js';

/**
 * 知识库这一行右侧的「更多」。
 *
 * 独立成一个文件不是为了复用，是因为**改名在这里有后果要说**：wiki 的链接按路径
 * 解析（`resolveWikiLink`），改掉文件名之后，正文里指向旧名字的 `[[链接]]` 会当场
 * 失效。这一版**不改写正文**——那是另一件事，牵扯到把别人的文件改花的风险——
 * 所以退而求其次：把有多少条会断数出来摆在对话框里，让用户自己决定改不改，
 * 而不是让他改完之后自己去发现。
 */
export function WikiFileActions(props: {
  path: string;
  workspace: string;
  port: WikiPort;
  onDeleted: () => void;
  onRenamed: (next: string) => void;
}) {
  const { rename } = props.port;
  const inbound = (props.port.snapshot?.links ?? []).filter(
    (link) => link.to === props.path && link.from !== props.path,
  ).length;
  return (
    <FileActionsButton
      name={props.path}
      workspace={props.workspace}
      onDelete={async () => {
        await props.port.remove?.(props.path);
        props.onDeleted();
      }}
      {...(rename === undefined
        ? {}
        : {
            onRename: async (name: string) => {
              props.onRenamed(await rename(props.path, name));
            },
            renameNotice:
              inbound === 0
                ? '这一页的链接地址会随文件名一起改变。'
                : `另有 ${inbound} 处链接指向这一页，改名后将失效，需要在正文中一并改掉。`,
          })}
    />
  );
}
