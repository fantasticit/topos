/**
 * 设置页的本地预览夹具：挂的是真实的设置页组件，后端换成内存里的假答复，
 * 不启动浏览器、不读写磁盘。状态由地址参数 `state` 决定：
 * `main` 已找到；`empty` 未找到；`invalid` 配置的路径不可用；`disconnected` 无法启动；
 * `error` 第一次读取失败、重试成功；`loading` 一直读不回来。
 * 「清除浏览数据」的几态（入口与确认对话框在 `main` 下点按钮即可看到）：`main` 确认后答成功；
 * `clearing` 确认后一直不答，停在进行中；`clear-failed` 确认后答没有清除。
 * 「导入登录状态」在 `main` 下点按钮答成功；`import-failed` 答不成。
 * 「已授权的网站」几态由地址参数 `sites` 决定（确认气泡点任一行的「撤销授权」即可看到）：
 * 缺省三行、撤销答成功；`empty` 没有授权；`revoke-failed` 三行、撤销答没有撤销。
 * 接管卡（S4）在 `view=handoff` 下：地址参数 `handoff` 缺省时「打开浏览器」答成功；
 * `reveal-failed` 答不成；`long` 模型给出的原因很长。
 */
import { createRoot } from 'react-dom/client';
import zhCN from 'antd/locale/zh_CN';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import '@topos/ui/shared/theme/tokens.css';
import '../src/surface/surface.css';
import {
  SETTINGS_CLEAR,
  SETTINGS_READ,
  SETTINGS_SAVE,
  SETTINGS_SITE_POLICY,
  SITES_LIST,
  SITES_REVOKE,
  type BrowserSettingsView,
  type SiteGrant,
} from '../src/settings-methods.js';
import { BrowserSettings } from '../src/surface/BrowserSettings.js';
import { HANDOFF_REVEAL, type HandoffPayload } from '../src/handoff-methods.js';
import { IMPORT_RUN, IMPORT_SOURCES } from '../src/import-methods.js';
import { HandoffCard } from '../src/surface/handoff/HandoffCard.js';

const SAMPLE_EXECUTABLE = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FOUND: Extract<BrowserSettingsView['status'], { available: true }> = {
  available: true,
  name: 'Google Chrome',
  executable: SAMPLE_EXECUTABLE,
  source: 'standard',
  version: '158.0.7000.1',
};

function initialView(state: string): BrowserSettingsView {
  const base = { revision: 0, executable: '', sitePolicy: 'interactions' } as const;
  if (state === 'empty') {
    return { ...base, status: { available: false, reason: 'not-found' } };
  }
  if (state === 'invalid') {
    return {
      ...base,
      revision: 1,
      executable: '/opt/browsers/chrome',
      status: { available: false, reason: 'configured-invalid' },
    };
  }
  if (state === 'disconnected') {
    return { ...base, status: { available: false, reason: 'cannot-run' } };
  }
  return { ...base, status: FOUND };
}

/** 初稿 S6 的示例数据（示例工作区名、任务名与本机地址，不是产品文字）。 */
const SAMPLE_GRANTS: readonly SiteGrant[] = [
  { id: 'g1', site: 'http://127.0.0.1:8080', scope: { kind: 'task', title: '导出上月账单' } },
  { id: 'g2', site: 'http://localhost:3000', scope: { kind: 'workspace', name: '官网改版' } },
  { id: 'g3', site: 'https://127.0.0.1:8443', scope: { kind: 'workspace', name: '官网改版' } },
];

/** 可导入登录状态的浏览器（产品名）。 */
const SAMPLE_SOURCES = [
  { id: 'edge', name: 'Microsoft Edge' },
  { id: 'chrome', name: 'Google Chrome' },
];

/** 「已授权的网站」的假后端：撤销成功就从列表里拿掉。 */
function sampleSites(sites: string) {
  let grants = sites === 'empty' ? [] : [...SAMPLE_GRANTS];
  return (method: string, params?: Record<string, unknown>) => {
    if (method === SITES_LIST) {
      return { grants };
    }
    const revoked = sites !== 'revoke-failed';
    if (revoked) {
      grants = grants.filter((one) => one.id !== params?.id);
    }
    return { revoked };
  };
}

/** 假后端：保存只认完整路径，其余方法答当前状态。 */
function sampleClient(state: string, sites: string): PluginSurfaceClient {
  let view = initialView(state);
  let reads = 0;
  const siteControl = sampleSites(sites);
  const callControl = async (method: string, params?: Record<string, unknown>) => {
    if (state === 'loading') {
      return new Promise<never>(() => undefined);
    }
    if (method === SITES_LIST || method === SITES_REVOKE) {
      return siteControl(method, params);
    }
    if (method === IMPORT_SOURCES) {
      return { sources: SAMPLE_SOURCES };
    }
    if (method === IMPORT_RUN) {
      return state === 'import-failed' ? { imported: false } : { imported: true, sites: 23 };
    }
    if (method === SETTINGS_READ && state === 'error' && reads++ === 0) {
      throw new Error('sample read failure');
    }
    if (method === SETTINGS_CLEAR) {
      return state === 'clearing'
        ? new Promise<never>(() => undefined)
        : { cleared: state !== 'clear-failed' };
    }
    if (method === SETTINGS_SAVE) {
      const executable = String(params?.executable ?? '');
      if (executable !== '' && !executable.startsWith('/')) {
        return { ...view, rejected: 'not-absolute' };
      }
      view = {
        ...view,
        revision: view.revision + 1,
        executable,
        status: executable === '' ? FOUND : { ...FOUND, executable, source: 'configured' },
      };
    }
    if (method === SETTINGS_SITE_POLICY) {
      view = {
        ...view,
        revision: view.revision + 1,
        sitePolicy: params?.sitePolicy === 'every-site' ? 'every-site' : 'interactions',
      };
    }
    return view;
  };
  return { callControl } as unknown as PluginSurfaceClient;
}

/** 初稿 S4 的示例数据（本机地址与模型原话的示例，不是产品文字）。 */
const SAMPLE_HANDOFF: HandoffPayload = {
  sessionId: 'sample-session',
  tabId: 'sample-tab',
  site: 'http://127.0.0.1:8080',
  reason: '该页面要求登录后才能查看账单。',
};
const LONG_REASON =
  '该页面要求登录后才能查看账单。登录页启用了两步验证，验证码会发送到绑定的手机上，需要由账户本人输入后才能继续导出上个月的账单。';

/** 接管卡的假后端：作答只是收下；「打开浏览器」答成功，`handoff=reveal-failed` 时答不成。 */
function sampleHandoffClient(handoff: string) {
  return {
    call: async () => ({ accepted: true }),
    callControl: async (method: string) =>
      method === HANDOFF_REVEAL ? { revealed: handoff !== 'reveal-failed' } : {},
  };
}

function previewOf(query: URLSearchParams) {
  if (query.get('view') === 'handoff') {
    const handoff = query.get('handoff') ?? 'main';
    const payload =
      handoff === 'long' ? { ...SAMPLE_HANDOFF, reason: LONG_REASON } : SAMPLE_HANDOFF;
    return (
      <main className="ba-handoff-page">
        <HandoffCard client={sampleHandoffClient(handoff)} payload={payload} />
      </main>
    );
  }
  return (
    <BrowserSettings
      client={sampleClient(query.get('state') ?? 'main', query.get('sites') ?? 'main')}
    />
  );
}

export function mountPluginSurface(element: HTMLElement) {
  const query = new URLSearchParams(location.search);
  const scheme = document.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light';
  const root = createRoot(element);
  root.render(
    // 与装载入口一样用中文语言包：确认气泡的「取消」取自它。
    <SurfaceConfigProvider scheme={scheme} locale={zhCN}>
      {previewOf(query)}
    </SurfaceConfigProvider>,
  );
  return () => root.unmount();
}

/** 仅供通用 gallery 发现，不注册产品路由。接管卡在产品里画在输入区，这里借会话页签的位置看。 */
export const previewEntryUrl = import.meta.url;
export const previewScenes = [
  { view: 'settings', title: '浏览器自动化', placement: 'settings', icon: 'globe' },
  { view: 'handoff', title: '浏览器自动化', placement: 'settings', icon: 'globe' },
] as const;
