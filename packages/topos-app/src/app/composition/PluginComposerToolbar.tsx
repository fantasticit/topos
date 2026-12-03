import { createPortal } from 'react-dom';
import { useComposerToolbar } from '@/features/conversation/index.js';
import { TaskComposerTools } from '@/features/conversation/index.js';
import { X } from '@topos/ui/icons.js';
import type { SurfaceReport } from '@topos/plugin-contract';
import { Button } from '@topos/ui/controls.js';
import { Popover, Tooltip } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import { digestOf } from '@/app/routing/surface-identity.js';
import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
  type PluginCatalogSurface,
} from '@/features/capabilities/data/index.js';
import { useLatched } from '@/shared/lib/use-latched.js';
import { PluginSurfaceIcon } from '@/shared/ui/PluginSurfaceIcon.js';

import { useAddonVisible, useComposerPort } from './plugin-composer-port.js';
import styles from './plugin-composer-toolbar.module.css';
import { PluginComposerInputAction } from './PluginComposerInputAction.js';

interface ToolbarBridge {
  readonly previewOrigin?: string | undefined;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

interface ToolbarConversation {
  readonly sessionId: string;
  readonly title: string;
  readonly pulse: number;
  readonly phase: string;
}

/** 首次上报之前给浮层正文留的高度：够插件画出自己的「正在计算…」一行。 */
const FIRST_REPORT_HEIGHT = 64;

/**
 * 进度圆环：插件只报一个 0–1 的数，平台画。
 *
 * 不随进度变色（状态判据不只靠颜色，design §23.11 未决 2 的缺省）；减少动态效果时由样式
 * 撤掉过渡。
 */
function ProgressRing(props: {
  readonly progress?: number | undefined;
  readonly tone?: 'neutral' | 'warning' | undefined;
}) {
  const value =
    props.progress === undefined
      ? undefined
      : Number((Math.min(Math.max(props.progress, 0), 1) * 100).toFixed(1));
  return (
    <svg
      className={styles.ring}
      viewBox="0 0 20 20"
      aria-hidden="true"
      data-addon-progress={value === undefined ? undefined : String(value)}
      data-pressure={props.tone === 'warning' ? 'high' : 'normal'}
    >
      <circle className={styles.ringTrack} cx="10" cy="10" r="8" pathLength="100" />
      {value === undefined || value === 0 ? null : (
        <circle
          className={styles.ringProgress}
          cx="10"
          cy="10"
          r="8"
          pathLength="100"
          strokeDasharray={`${String(value)} 100`}
        />
      )}
    </svg>
  );
}

function ComposerPopoverAddon(props: {
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly bridge: ToolbarBridge | undefined;
  readonly conversation?: ToolbarConversation | undefined;
  readonly surface: PluginCatalogSurface;
  readonly workspace?: Readonly<{ id: string; name: string }> | undefined;
}) {
  const toolbar = useComposerToolbar();
  const { surface } = props;
  const visible = useAddonVisible(surface);
  const composer = useComposerPort(surface.pluginId);
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  const [report, setReport] = useState<SurfaceReport>({});
  const trigger = useRef<HTMLButtonElement>(null);
  const sessionId = props.conversation?.sessionId;
  /*
   * **换会话就把手上的上报清掉。** 那份数属于上一条会话，留着就是拿别人的数冒充这一条的；
   * 新会话的数由插件自己重算后再报上来。
   */
  useEffect(() => {
    setReport({});
    setOpen(false);
  }, [sessionId, props.workspace?.id]);
  const onReport = useCallback((next: SurfaceReport) => {
    setReport((previous) => ({ ...previous, ...next }));
  }, []);
  const restoreFocus = () => {
    const destination =
      surface.composerTrigger === 'status'
        ? trigger.current
        : toolbar.target?.closest('form')?.querySelector<HTMLButtonElement>('[data-plus-toggle]');
    destination?.focus();
  };
  const close = () => {
    setOpen(false);
    restoreFocus();
  };
  const content = (
    <div
      className={styles.panel}
      data-composer-popover={surface.id}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <header className={styles.header}>
        <strong>{surface.title}</strong>
        <Button
          type="text"
          aria-label={`关闭${surface.title}`}
          icon={<X size={17} />}
          onClick={close}
        />
      </header>
      <div
        className={styles.body}
        style={{ height: `${String(report.height ?? FIRST_REPORT_HEIGHT)}px` }}
      >
        <PluginSurfaceHost
          presented={open && visible}
          active
          visible={visible}
          appearance={props.appearance}
          bridge={props.bridge}
          composer={composer}
          {...(props.conversation === undefined ? {} : { conversation: props.conversation })}
          onDismiss={() => {
            // 只收起此刻开着的这一个；关着时 Esc 不该把焦点拽到触发钮上。
            if (!openRef.current) {
              return false;
            }
            close();
            return true;
          }}
          onReport={onReport}
          surface={surface}
          {...(props.workspace === undefined ? {} : { workspace: props.workspace })}
        />
      </div>
    </div>
  );
  // 不满足显示条件时触发钮隐藏、浮层合上，界面常驻不卸载（B 类）：条件切换不再重新加载。
  const element = (
    <Popover
      classNames={{ root: styles.popover ?? '' }}
      trigger="click"
      placement="topRight"
      open={open && visible}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          restoreFocus();
        }
      }}
      /*
       * **iframe 常驻**：关着的时候也要有人上报进度，否则触发钮上的圆环恒为 0。
       * 浮层关闭只是把它藏起来（`forceRender` + 不随隐藏销毁），不卸载。
       */
      forceRender
      // 关闭后仍更新展示状态，使驻留模块及时释放交互资源。
      fresh
      destroyOnHidden={false}
      content={content}
    >
      <Tooltip
        title={report.label ?? surface.title}
        trigger={['hover', 'focus']}
        open={open ? false : undefined}
      >
        <Button
          ref={trigger}
          type="text"
          htmlType="button"
          data-composer-addon-trigger={surface.id}
          data-composer-addon-progress={report.progress === undefined ? undefined : 'true'}
          hidden={!visible}
          aria-label={report.label ?? surface.title}
          aria-expanded={open}
          {...(report.caption === undefined ? {} : { 'data-composer-addon-caption': 'true' })}
          icon={
            surface.composerTrigger !== 'status' ? (
              <PluginSurfaceIcon name={surface.icon} size={18} />
            ) : (
              <ProgressRing progress={report.progress} tone={report.progressTone} />
            )
          }
        >
          {surface.composerTrigger === 'status' ? null : surface.title}
        </Button>
      </Tooltip>
    </Popover>
  );
  const target = surface.composerTrigger === 'status' ? toolbar.target : toolbar.menuTarget;
  return target ? createPortal(element, target) : null;
}

/**
 * 输入框工具条上的插件触发钮（`composer-addon` 槽、`popover` 布局，design §23.11）。
 *
 * 应用不识别插件标识、也不持有插件状态：插件 active、后台曾连接时即可显示；首页也能写入当前草稿；
 * 任何一条不满足都整枚不出、不占位，也不发起任何调用。
 */
export function PluginComposerToolbar(props: {
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly bridge?: ToolbarBridge | undefined;
  readonly catalog: readonly PluginCatalogRow[];
  readonly conversation?: ToolbarConversation | undefined;
  readonly workspace?: Readonly<{ id: string; name: string }> | undefined;
}) {
  const { bridge, conversation } = props;
  // 首次连上之前不画；之后断连时照常渲染，由承载器冻结（断连状态），不卸载。
  const connectedOnce = useLatched(bridge !== undefined);
  if (!connectedOnce) {
    return null;
  }
  const surfaces = activeCatalogSurfaces(props.catalog, 'composer-addon').filter(
    (surface) =>
      surface.layout === 'popover' ||
      (surface.layout === 'inline' && surface.composerPlacement === 'action'),
  );
  if (surfaces.length === 0) {
    return null;
  }
  return (
    <>
      {surfaces.map((surface) =>
        surface.layout === 'inline' ? (
          <PluginComposerInputAction
            key={`${surface.pluginId}:${surface.id}:${digestOf(props.catalog, surface.pluginId)}`}
            appearance={props.appearance}
            bridge={bridge}
            conversation={conversation}
            workspace={props.workspace}
            surface={surface}
          />
        ) : (
          <ComposerPopoverAddon
            key={`${surface.pluginId}:${surface.id}:${digestOf(props.catalog, surface.pluginId)}`}
            appearance={props.appearance}
            bridge={bridge}
            conversation={conversation}
            surface={surface}
            workspace={props.workspace}
          />
        ),
      )}
    </>
  );
}

/** 根组合只传会话与工作区事实；缺席分支在这里收口，与 `pluginComposerAddonsOf` 同形。 */
export function pluginComposerToolbarOf(
  {
    appearance,
    bridge,
    pluginCatalog: catalog,
  }: Readonly<{
    appearance: AppearancePlatformPort;
    bridge: ToolbarBridge | undefined;
    pluginCatalog: readonly PluginCatalogRow[];
  }>,
  current:
    | { readonly sessionId: string; readonly title?: string | undefined; readonly phase: string }
    | undefined,
  pulse: number,
  workspace: Readonly<{ id: string; name: string }> | undefined,
) {
  return (
    <>
      <TaskComposerTools />
      <PluginComposerToolbar
        appearance={appearance}
        bridge={bridge}
        catalog={catalog}
        conversation={
          current === undefined
            ? undefined
            : {
                sessionId: current.sessionId,
                title: current.title ?? '',
                pulse,
                phase: current.phase,
              }
        }
        workspace={workspace}
      />
    </>
  );
}
