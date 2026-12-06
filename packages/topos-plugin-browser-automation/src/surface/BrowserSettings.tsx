/**
 * 浏览器自动化设置页（本 change 初稿 v1 的 S1、S2、S6、S7）：
 * 第一组「本机浏览器」是状态行与路径行；第二组是一张卡，第一行说明独立资料并提供「打开浏览器」，
 * 其后是「从日常浏览器导入登录状态」（U29，见 `ImportRow.tsx`；本机没有可导入的浏览器时不出现），
 * 最后一行是「清除浏览数据」（见 `ClearDataRow.tsx`），清除失败的提示在页面顶部。
 * 「已授权的网站」上方是「网站访问审批」一行（U33，见 `SitePolicyRow.tsx`），同样始终出现。
 * 第三组「已授权的网站」（见 `SiteGrants.tsx`）：读不到并进本页的读取失败提示，撤销失败的提示
 * 在页面顶部、带「重新读取」；它与浏览器可不可用无关，始终出现。
 * 状态与路径都以后端答复为准，前端不判可用性；浏览器不可用时第二组整组不出现。
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button, Skeleton } from 'antd';
import { TriangleAlert } from '@topos/ui/icons.js';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import {
  SETTINGS_OPEN,
  SETTINGS_READ,
  SETTINGS_REDETECT,
  SETTINGS_SAVE,
  SETTINGS_SITE_POLICY,
} from '../settings-methods.js';
import type { SitePolicy } from '../site-policy.js';
import {
  CLEAR_FAILED,
  GROUP_TITLE,
  OPEN_BROWSER,
  PROFILE_HINT,
  PROFILE_TITLE,
  READ_AGAIN,
  READ_FAILED,
  REVOKE_FAILED,
  SAVE_FAILED,
  type BrowserSettingsView,
} from './browser-status.js';
import { BrowserPathField } from './BrowserPathField.js';
import { BrowserStatusRow } from './BrowserStatusRow.js';
import { ClearDataRow } from './ClearDataRow.js';
import { ImportRow } from './ImportRow.js';
import { SiteGrants } from './SiteGrants.js';
import { SitePolicyRow } from './SitePolicyRow.js';

type LoadMethod = typeof SETTINGS_READ | typeof SETTINGS_REDETECT;

function ProfileGroup(props: {
  readonly opening: boolean;
  readonly onOpen: () => void;
  /** 同一张卡里的后续行。 */
  readonly children: ReactNode;
}) {
  return (
    <div className="ba-card" data-wallpaper-surface data-browser-profile>
      <SettingsRow title={PROFILE_TITLE} description={PROFILE_HINT}>
        <Button
          className="ba-below"
          data-browser-open
          aria-busy={props.opening}
          aria-disabled={props.opening}
          onClick={props.onOpen}
        >
          {OPEN_BROWSER}
        </Button>
      </SettingsRow>
      {props.children}
    </div>
  );
}

export function BrowserSettings({ client }: { client: PluginSurfaceClient }) {
  const [view, setView] = useState<BrowserSettingsView>();
  const [error, setError] = useState('');
  const [reads, setReads] = useState(0);
  const [opening, setOpening] = useState(false);
  const [clearFailed, setClearFailed] = useState(false);
  // 「已授权的网站」一组：读不到并进本页的读取失败提示；撤销失败另起一句。
  const [siteReads, setSiteReads] = useState(0);
  const [sitesFailed, setSitesFailed] = useState(false);
  const [revokeFailed, setRevokeFailed] = useState(false);
  const load = useCallback(
    async (method: LoadMethod) => {
      try {
        const next = (await client.callControl(method)) as BrowserSettingsView;
        setView(next);
        if (method === SETTINGS_READ) {
          setReads((count) => count + 1);
        }
        setError('');
      } catch {
        setError(READ_FAILED);
      }
    },
    [client],
  );
  useEffect(() => {
    void load(SETTINGS_READ);
  }, [load]);
  const save = async (executable: string) => {
    if (!view) {
      throw new Error('BROWSER_SETTINGS_NOT_LOADED');
    }
    setError('');
    try {
      const next = (await client.callControl(SETTINGS_SAVE, {
        expectedRevision: view.revision,
        executable,
      })) as BrowserSettingsView;
      setView(next);
      return next;
    } catch (failure) {
      setError(SAVE_FAILED);
      throw failure;
    }
  };
  const saveSitePolicy = async (sitePolicy: SitePolicy) => {
    if (!view) {
      throw new Error('BROWSER_SETTINGS_NOT_LOADED');
    }
    setError('');
    try {
      setView(
        (await client.callControl(SETTINGS_SITE_POLICY, {
          expectedRevision: view.revision,
          sitePolicy,
        })) as BrowserSettingsView,
      );
    } catch (failure) {
      setError(SAVE_FAILED);
      throw failure;
    }
  };
  const open = () => {
    if (opening) {
      return;
    }
    setOpening(true);
    // 启动不了由后端答成「无法启动」这一状态；调用本身失败就重新读取，读不到再由读取失败提示接手。
    client
      .callControl(SETTINGS_OPEN)
      .then(
        (next) => setView(next as BrowserSettingsView),
        () => load(SETTINGS_READ),
      )
      .finally(() => setOpening(false));
  };
  /** 「重新读取」：设置与已授权的网站一起重新读；撤销失败的提示随之收起。 */
  const readAgain = () => {
    setRevokeFailed(false);
    setSiteReads((count) => count + 1);
    void load(SETTINGS_READ);
  };
  const readError = error || (sitesFailed ? READ_FAILED : '');
  return (
    <main className="ba-settings">
      {readError && (
        <div className="ba-alert" role="alert">
          <span>{readError}</span>
          <Button onClick={readAgain}>{READ_AGAIN}</Button>
        </div>
      )}
      {revokeFailed ? (
        <div className="ba-alert ba-alert-marked" role="alert" data-browser-site-revoke-failed>
          <TriangleAlert className="ba-alert-glyph" size={16} aria-hidden="true" />
          <span>{REVOKE_FAILED}</span>
          <Button onClick={readAgain}>{READ_AGAIN}</Button>
        </div>
      ) : null}
      {/* 清除失败只在入口还在时提示：浏览器不可用后入口随卡消失，这句也不再成立。 */}
      {clearFailed && view?.status.available === true ? (
        <div className="ba-alert ba-alert-marked" role="alert" data-browser-wipe-failed>
          <TriangleAlert className="ba-alert-glyph" size={16} aria-hidden="true" />
          <span>{CLEAR_FAILED}</span>
        </div>
      ) : null}
      {!view ? (
        <Skeleton active={false} />
      ) : (
        <>
          <SettingsGroup title={GROUP_TITLE}>
            <BrowserStatusRow status={view.status} onRedetect={() => load(SETTINGS_REDETECT)} />
            {/* 只有重新读取才重置输入；保存后保留「已保存」提示。 */}
            <BrowserPathField key={reads} view={view} onSave={save} />
          </SettingsGroup>
          {view.status.available ? (
            <ProfileGroup opening={opening} onOpen={open}>
              <ImportRow client={client} />
              <ClearDataRow client={client} onFailed={setClearFailed} />
            </ProfileGroup>
          ) : null}
          <SitePolicyRow policy={view.sitePolicy} onSave={saveSitePolicy} />
          <SiteGrants
            client={client}
            reads={siteReads}
            onReadFailed={setSitesFailed}
            onRevokeFailed={setRevokeFailed}
          />
        </>
      )}
    </main>
  );
}
