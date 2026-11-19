/**
 * 配置页的两节：「搜索服务」与「网络连接」（S-WEB-02 ～ 05）。每节一行状态 + 若干字段；字段说明在左、控件在右，
 * 窄窗口单列（容器查询）。界面不出现配置键名、环境变量名与错误码（design §2.3）。
 */
import { Checkbox, Input, Switch } from '@topos/ui/controls.js';
import { useId, type ReactNode } from 'react';

import type { WebSettingsRejection, WebSettingsSaveResult } from '../../settings-contract.js';
import { networkStatusCopy, searchStatusCopy } from './status-copy.js';
import { StatusLine } from './StatusLine.js';
import styles from './web-settings.module.css';

export interface Draft {
  readonly endpoint: string;
  readonly allowOtherChannel: boolean;
  readonly proxy: string;
  readonly noProxy: string;
  readonly allowFakeIp: boolean;
}

const NOT_SAVED = '本次未保存任何更改。';

const FIELD_ERRORS = {
  'endpoint-not-https': `搜索端点需要以 https:// 开头。${NOT_SAVED}`,
  'proxy-not-http': `代理地址需要以 http:// 或 https:// 开头，例如 http://127.0.0.1:7890。${NOT_SAVED}`,
  'no-proxy-without-proxy': `只有填写了代理地址时，不经代理的地址才会生效。请先填写代理地址，或清空此项。${NOT_SAVED}`,
} as const;

type FieldError = keyof typeof FIELD_ERRORS;

const DEFAULT_ENDPOINT = 'https://api.deepseek.com/anthropic/v1/messages';
const ENDPOINT_DESC_DEEPSEEK =
  '留空时使用 DeepSeek 的默认端点。仅在经企业网关转发搜索请求时填写，须以 https:// 开头；可以是公网地址，或 10.x、172.16–31.x、192.168.x 段的企业内网地址。';
const ENDPOINT_DESC_OTHER =
  '该渠道没有默认的搜索端点。填写该渠道网关提供的兼容搜索端点（须以 https:// 开头，可以是公网地址，或 10.x、172.16–31.x、192.168.x 段的企业内网地址），并在下方确认后才能使用网页搜索。';
const PROXY_DESC = '留空时依次使用应用启动时的代理环境变量、系统代理设置。填写后优先于这两者。';
const NO_PROXY_DESC =
  '以逗号分隔的主机名或域名后缀，访问它们时直接连接。只在上方填写了代理地址时生效。';
const FAKE_IP_DESC =
  '部分代理软件的 fake-ip 模式会把所有网址解析到 198.18.0.0/15 地址段。开启后，未使用代理时也允许连接这一段地址，由代理软件接管转发。';
const FAKE_IP_RISK =
  '开启后，指向内部网络的网址也可能经代理软件被访问。能填写代理地址时，优先填写代理地址。';

function Field(props: {
  readonly label: string;
  readonly description: ReactNode;
  readonly error?: FieldError | undefined;
  readonly field: string;
  readonly children: (ids: { readonly input: string; readonly described: string }) => ReactNode;
}) {
  const input = useId();
  const errorId = useId();
  const descId = useId();
  const described = props.error === undefined ? descId : `${descId} ${errorId}`;
  return (
    <div className={styles.field} data-web-field={props.field}>
      <div>
        <label htmlFor={input} className={styles.label}>
          {props.label}
        </label>
        <div id={descId} className={styles.hint}>
          {props.description}
        </div>
      </div>
      <div className={styles.control}>
        {props.children({ input, described })}
        {props.error === undefined ? null : (
          <p id={errorId} className={styles.fieldError} data-web-field-error={props.error}>
            <span aria-hidden="true">✕ </span>
            {FIELD_ERRORS[props.error]}
          </p>
        )}
      </div>
    </div>
  );
}

interface SectionProps {
  readonly view: WebSettingsSaveResult;
  readonly draft: Draft;
  readonly rejection: WebSettingsRejection;
  readonly onEdit: (patch: Partial<Draft>) => void;
}

export function SearchSection(
  props: SectionProps & { readonly onResetProvider: () => void; readonly resetting: boolean },
) {
  const { view, draft } = props;
  const headingId = useId();
  // 确认框只在所绑渠道不是 DeepSeek 时出现（DeepSeek 渠道下这一项没有作用，不摆）。
  const otherChannel = view.search.kind !== 'unbound' && !view.search.deepSeekChannel;
  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.heading}>
        搜索服务
      </h2>
      <p className={styles.hint}>搜索请求与抓取网页使用下方「网络连接」中的同一代理设置。</p>
      <StatusLine
        scope="search"
        kind={view.search.kind}
        copy={searchStatusCopy(view.search)}
        onResetProvider={props.onResetProvider}
        resetting={props.resetting}
      />
      <Field
        field="endpoint"
        label="搜索端点"
        description={otherChannel ? ENDPOINT_DESC_OTHER : ENDPOINT_DESC_DEEPSEEK}
        error={props.rejection.endpoint}
      >
        {({ input, described }) => (
          <Input
            id={input}
            className={styles.input}
            value={draft.endpoint}
            placeholder={otherChannel ? '未填写' : DEFAULT_ENDPOINT}
            spellCheck={false}
            autoComplete="off"
            status={props.rejection.endpoint === undefined ? '' : 'error'}
            aria-invalid={props.rejection.endpoint !== undefined}
            aria-describedby={described}
            onChange={(event) => props.onEdit({ endpoint: event.target.value })}
          />
        )}
      </Field>
      {otherChannel ? (
        <div className={styles.confirm} data-web-confirm="true">
          <Checkbox
            checked={draft.allowOtherChannel}
            onChange={(event) => props.onEdit({ allowOtherChannel: event.target.checked })}
          >
            <span className={styles.label}>
              允许将「{view.search.channelName ?? '所选'}」渠道的密钥发送到上方的搜索端点
            </span>
            <span className={styles.confirmNote}>
              为网页搜索指定的档案不属于 DeepSeek
              渠道。确认后，每次搜索都会用该渠道的密钥向上方端点发起请求；请确认该端点由您或您的组织管理。
            </span>
          </Checkbox>
        </div>
      ) : null}
    </section>
  );
}

export function NetworkSection(props: SectionProps) {
  const { view, draft } = props;
  const headingId = useId();
  const switchLabel = useId();
  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.heading}>
        网络连接
      </h2>
      <p className={styles.hint}>抓取网页与网页搜索均使用。</p>
      <StatusLine scope="network" kind={view.network.kind} copy={networkStatusCopy(view.network)} />
      <Field field="proxy" label="代理地址" description={PROXY_DESC} error={props.rejection.proxy}>
        {({ input, described }) => (
          <Input
            id={input}
            className={styles.input}
            value={draft.proxy}
            placeholder="使用环境变量或系统设置"
            spellCheck={false}
            autoComplete="off"
            status={props.rejection.proxy === undefined ? '' : 'error'}
            aria-invalid={props.rejection.proxy !== undefined}
            aria-describedby={described}
            onChange={(event) => props.onEdit({ proxy: event.target.value })}
          />
        )}
      </Field>
      <Field
        field="no-proxy"
        label="不经代理的地址"
        description={NO_PROXY_DESC}
        error={props.rejection.noProxy}
      >
        {({ input, described }) => (
          <Input
            id={input}
            className={styles.input}
            value={draft.noProxy}
            placeholder="未填写"
            spellCheck={false}
            autoComplete="off"
            status={props.rejection.noProxy === undefined ? '' : 'error'}
            aria-invalid={props.rejection.noProxy !== undefined}
            aria-describedby={described}
            onChange={(event) => props.onEdit({ noProxy: event.target.value })}
          />
        )}
      </Field>
      <div className={styles.field} data-web-field="fake-ip">
        <div>
          <span id={switchLabel} className={styles.label}>
            兼容代理软件的 fake-ip 模式
          </span>
          <div className={styles.hint}>
            {FAKE_IP_DESC}
            <br />
            {FAKE_IP_RISK}
          </div>
        </div>
        <div className={styles.switch}>
          <Switch
            aria-labelledby={switchLabel}
            checked={draft.allowFakeIp}
            data-web-fake-ip="true"
            onChange={(checked) => props.onEdit({ allowFakeIp: checked })}
          />
        </div>
      </div>
    </section>
  );
}
