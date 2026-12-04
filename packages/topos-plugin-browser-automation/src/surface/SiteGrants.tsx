/**
 * 「已授权的网站」一组（本 change 初稿 v1 的 S6）：每个授权一行，站点（等宽字）在上、范围在下，
 * 行尾「撤销授权」。全部列出，不折叠、不分页。
 *
 * - 读取：挂上时与页面「重新读取」时各问一次后端；读不到交给页面按读取失败提示，本组不出现。
 * - 撤销：点按钮只出确认气泡（焦点在「取消」，Esc 与「取消」只收起气泡并把焦点还给按钮）；
 *   在气泡里确认才以那一行的句柄调后端，在途时确定按钮进入加载态、气泡不收、不重复发起。
 * - 成功：该行消失，焦点落到原位置的下一行（没有下一行就上一行）；撤完最后一行即空态，焦点落在
 *   空态那一句上。不另出成功提示。
 * - 失败：该行保留，交给页面在顶部提示；焦点还给那一行的按钮。下一次撤销开始时提示收起。
 * - 行消失不做位移动画。
 */
import { useEffect, useRef, useState } from 'react';
import { Button, Skeleton } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { OwnedPopconfirm, SettingsGroup, SettingsHint, SettingsRow } from '@topos/ui/v6.js';
import {
  SITES_LIST,
  SITES_REVOKE,
  type SiteGrant,
  type SiteGrantList,
  type SiteRevokeResult,
} from '../settings-methods.js';
import {
  REVOKE,
  REVOKE_CONFIRM_BODY,
  revokeConfirmTitleOf,
  scopeLineOf,
  SITES_EMPTY,
  SITES_TITLE,
} from './browser-status.js';

/** 撤销成功后焦点的去处：某一行（按句柄）或空态。 */
type FocusTarget = { readonly id: string } | 'empty';

function isGrantList(answer: unknown): answer is SiteGrantList {
  return Array.isArray((answer as Partial<SiteGrantList> | null | undefined)?.grants);
}

/** 拿掉一行，并定下焦点的去处：原位置的下一行，没有就上一行，都没有就空态。 */
function withoutGrant(
  grants: readonly SiteGrant[],
  id: string,
): { readonly rest: readonly SiteGrant[]; readonly focus: FocusTarget } {
  const index = grants.findIndex((one) => one.id === id);
  const rest = grants.filter((one) => one.id !== id);
  const next = rest[Math.min(Math.max(index, 0), rest.length - 1)];
  return { rest, focus: next === undefined ? 'empty' : { id: next.id } };
}

function GrantRow(props: {
  readonly grant: SiteGrant;
  readonly confirming: boolean;
  readonly revoking: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: () => void;
  readonly triggerRef: (element: HTMLElement | null) => void;
}) {
  const { grant } = props;
  const siteId = `ba-site-${grant.id}`;
  return (
    <div
      className="ba-site-grant"
      data-browser-site-grant={grant.id}
      data-browser-site-scope={grant.scope.kind}
    >
      <SettingsRow
        title={
          <span className="ba-site" id={siteId}>
            {grant.site}
          </span>
        }
        description={scopeLineOf(grant.scope)}
      >
        <div className="ba-below">
          <OwnedPopconfirm
            open={props.confirming}
            onOpenChange={props.onOpenChange}
            placement="bottomRight"
            icon={null}
            classNames={{ root: 'ba-popconfirm' }}
            title={revokeConfirmTitleOf(grant.site)}
            description={REVOKE_CONFIRM_BODY}
            okText={REVOKE}
            okButtonProps={{
              danger: true,
              className: 'ba-danger-confirm',
              loading: props.revoking,
              'aria-busy': props.revoking,
              'data-browser-site-confirm': '',
            }}
            cancelButtonProps={{ 'data-browser-site-cancel': '' }}
            destroyOnHidden
            // 气泡挂到页面上之后才能把焦点放进去：按钮自带的自动聚焦发生在气泡挂上之前，落空。
            afterOpenChange={(open) => {
              if (open) {
                document
                  .querySelector<HTMLElement>('.ba-popconfirm [data-browser-site-cancel]')
                  ?.focus();
              }
            }}
            onConfirm={props.onConfirm}
          >
            <Button ref={props.triggerRef} data-browser-site-revoke aria-describedby={siteId}>
              {REVOKE}
            </Button>
          </OwnedPopconfirm>
        </div>
      </SettingsRow>
    </div>
  );
}

export function SiteGrants(props: {
  readonly client: PluginSurfaceClient;
  /** 页面「重新读取」的次数；变了就重新问一次后端。 */
  readonly reads: number;
  /** 读不读得到；页面据此显示本页的读取失败提示。须是稳定的函数。 */
  readonly onReadFailed: (failed: boolean) => void;
  /** 撤销失败与否；新一次撤销开始时报 false。须是稳定的函数。 */
  readonly onRevokeFailed: (failed: boolean) => void;
}) {
  const { client, reads, onReadFailed, onRevokeFailed } = props;
  const [grants, setGrants] = useState<readonly SiteGrant[]>();
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState<string>();
  const [revoking, setRevoking] = useState<string>();
  // 气泡的确定按钮点下后 antd 会立刻请求收起；在途标记必须同步可读，不能等状态更新。
  const inFlight = useRef<string | undefined>(undefined);
  const triggers = useRef(new Map<string, HTMLElement>());
  const empty = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<FocusTarget | undefined>(undefined);

  useEffect(() => {
    let current = true;
    const settle = (answer: unknown) => {
      if (!current) {
        return;
      }
      const ok = isGrantList(answer);
      setGrants(ok ? answer.grants : undefined);
      setFailed(!ok);
      onReadFailed(!ok);
    };
    client.callControl(SITES_LIST).then(settle, () => settle(undefined));
    return () => {
      current = false;
    };
  }, [client, reads, onReadFailed]);

  useEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = undefined;
    if (target === 'empty') {
      empty.current?.focus();
    } else if (target !== undefined) {
      triggers.current.get(target.id)?.focus();
    }
  }, [grants]);

  const revoke = (grant: SiteGrant) => {
    if (inFlight.current !== undefined) {
      return;
    }
    inFlight.current = grant.id;
    setRevoking(grant.id);
    onRevokeFailed(false);
    // 后端只答成与不成；调用本身失败同样算没撤销。
    client
      .callControl(SITES_REVOKE, { id: grant.id })
      .then(
        (answer) => (answer as SiteRevokeResult).revoked === true,
        () => false,
      )
      .then((revoked) => {
        inFlight.current = undefined;
        setRevoking(undefined);
        setConfirming(undefined);
        if (!revoked) {
          onRevokeFailed(true);
          triggers.current.get(grant.id)?.focus();
          return;
        }
        setGrants((current) => {
          const { rest, focus } = withoutGrant(current ?? [], grant.id);
          pendingFocus.current = focus;
          return rest;
        });
      });
  };

  const openChange = (grant: SiteGrant, open: boolean) => {
    if (inFlight.current !== undefined) {
      return;
    }
    setConfirming(open ? grant.id : undefined);
    if (!open) {
      triggers.current.get(grant.id)?.focus();
    }
  };

  if (failed) {
    return null;
  }
  if (grants === undefined) {
    return (
      <SettingsGroup title={SITES_TITLE}>
        <Skeleton active={false} title={false} paragraph={{ rows: 2 }} />
      </SettingsGroup>
    );
  }
  return (
    <div className="ba-sites" data-browser-sites>
      <SettingsGroup title={SITES_TITLE}>
        {grants.length === 0 ? (
          <div ref={empty} tabIndex={-1} className="ba-sites-empty" data-browser-sites-empty>
            <SettingsHint>{SITES_EMPTY}</SettingsHint>
          </div>
        ) : (
          grants.map((grant) => (
            <GrantRow
              key={grant.id}
              grant={grant}
              confirming={confirming === grant.id}
              revoking={revoking === grant.id}
              onOpenChange={(open) => openChange(grant, open)}
              onConfirm={() => revoke(grant)}
              triggerRef={(element) => {
                if (element === null) {
                  triggers.current.delete(grant.id);
                } else {
                  triggers.current.set(grant.id, element);
                }
              }}
            />
          ))
        )}
      </SettingsGroup>
    </div>
  );
}
