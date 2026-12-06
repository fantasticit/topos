import { Dropdown } from 'antd';
import type { MenuProps } from 'antd';

import { Button } from '../../../illustrated/controls.js';
import { Download as DownloadSimple, Ellipsis, ExternalLink, FolderOpen } from '../../../icons.js';
import styles from './file-preview-pane.module.css';

/** 预览栏标题栏上关闭键之前的那几枚动作；不给即不摆。 */
export interface PreviewAction {
  readonly key: 'open-default' | 'download' | 'download-original' | 'reveal';
  /** 菜单项文字与图标按钮的 tooltip 同一句。 */
  readonly title: string;
  /** 图标按钮的无障碍名；缺省同 `title`。 */
  readonly label?: string;
  readonly loading?: boolean;
  /** 直接下载走链接：图标按钮是 `<a download>`，菜单项由这里代为点一次。 */
  readonly href?: string | undefined;
  readonly download?: string | undefined;
  readonly onClick?: (() => void) | undefined;
}

const ICONS: Readonly<Record<PreviewAction['key'], typeof DownloadSimple>> = {
  'open-default': ExternalLink,
  download: DownloadSimple,
  'download-original': DownloadSimple,
  /*
   * **与表格行末那枚同一个图标。** `ArrowSquareOut` 在这个界面里已经有固定含义了
   * （去浏览器、去另一个页面打开），拿它表示"在文件管理器里定位这个文件"会让同一枚
   * 图形在一屏里说两件事。
   */
  reveal: FolderOpen,
};

function follow(action: PreviewAction): void {
  if (action.onClick !== undefined) {
    action.onClick();
    return;
  }
  if (action.href === undefined) {
    return;
  }
  const anchor = document.createElement('a');
  anchor.href = action.href;
  if (action.download !== undefined) {
    anchor.download = action.download;
  }
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

/**
 * 宽时逐枚摆成图标按钮；预览栏窄到摆不下时（容器查询，见样式）收进「更多」菜单，
 * 菜单项文字同 tooltip。两份同时在 DOM 里，**任一时刻只显示其中一份**。
 */
export function FilePreviewActions(props: { readonly actions: readonly PreviewAction[] }) {
  if (props.actions.length === 0) {
    return null;
  }
  const items: MenuProps['items'] = props.actions.map((action) => {
    const Icon = ICONS[action.key];
    return {
      key: action.key,
      label: action.title,
      icon: <Icon size={15} />,
      disabled: action.loading === true,
    };
  });
  return (
    <>
      <div className={styles.wideActions} data-preview-actions="wide">
        {props.actions.map((action) => {
          const Icon = ICONS[action.key];
          return (
            <Button
              key={action.key}
              type="text"
              size="small"
              aria-label={action.label ?? action.title}
              title={action.title}
              data-preview-action={action.key}
              icon={<Icon size={15} />}
              loading={action.loading === true}
              {...(action.href === undefined
                ? { onClick: () => action.onClick?.() }
                : { href: action.href, download: action.download ?? true })}
            />
          );
        })}
      </div>
      <div className={styles.narrowActions} data-preview-actions="narrow">
        <Dropdown
          trigger={['click']}
          menu={{
            items,
            onClick: ({ key }) => {
              const action = props.actions.find((candidate) => candidate.key === key);
              if (action !== undefined) {
                follow(action);
              }
            },
          }}
        >
          <Button
            type="text"
            size="small"
            aria-label="更多"
            title="更多"
            data-preview-more="true"
            icon={<Ellipsis size={15} />}
          />
        </Dropdown>
      </div>
    </>
  );
}
