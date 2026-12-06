/**
 * 「从日常浏览器导入登录状态」一行（U29）：在「浏览器配置」卡里、「打开浏览器」那一行之下。
 *
 * - 挂上时问后端本机有哪些可导入的浏览器；没有（含不支持的系统）或问不到时整行不出现，
 *   「打开浏览器」手动登录的路径照旧。
 * - 选浏览器、点「导入登录状态」。在途时按钮加载、下拉禁用，不重复发起；macOS 会弹系统的
 *   钥匙串授权窗口，那是系统界面。
 * - 结果在提示下方一句：成功带勾（role=status），失败带警示图标（role=alert），不只靠颜色区分。
 *   只存在组件状态里；换浏览器或再次导入时收起。
 */
import { useEffect, useId, useState } from 'react';
import { Button, Select } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { Check, TriangleAlert } from '@topos/ui/icons.js';
import { SettingsRow } from '@topos/ui/v6.js';
import {
  IMPORT_RUN,
  IMPORT_SOURCES,
  type ImportResult,
  type ImportSourceList,
  type ImportSourceView,
} from '../import-methods.js';
import {
  IMPORT_ACTION,
  IMPORT_HINT,
  IMPORT_TITLE,
  importCloseHintOf,
  importedOf,
  importFailedOf,
} from './browser-status.js';

type Outcome =
  | { readonly kind: 'idle' | 'importing' | 'failed' }
  | {
      readonly kind: 'imported';
      readonly sites: number;
    };

function isSourceList(answer: unknown): answer is ImportSourceList {
  return Array.isArray((answer as Partial<ImportSourceList> | null | undefined)?.sources);
}

function ImportOutcome(props: { readonly outcome: Outcome; readonly browser: string }) {
  const { outcome } = props;
  if (outcome.kind === 'imported') {
    return (
      <p className="ba-import-note" role="status" data-browser-import-result="imported">
        <Check className="ba-import-glyph" size={14} aria-hidden="true" />
        <span>{importedOf(outcome.sites)}</span>
      </p>
    );
  }
  if (outcome.kind === 'failed') {
    return (
      <p
        className="ba-import-note ba-import-failed"
        role="alert"
        data-browser-import-result="failed"
      >
        <TriangleAlert className="ba-import-glyph" size={14} aria-hidden="true" />
        <span>{importFailedOf(props.browser)}</span>
      </p>
    );
  }
  return null;
}

export function ImportRow(props: { readonly client: PluginSurfaceClient }) {
  const { client } = props;
  const field = useId();
  const [sources, setSources] = useState<readonly ImportSourceView[]>([]);
  const [selected, setSelected] = useState<string>();
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });

  useEffect(() => {
    let current = true;
    client.callControl(IMPORT_SOURCES).then(
      (answer) => {
        if (current && isSourceList(answer)) {
          setSources(answer.sources);
          setSelected(answer.sources[0]?.id);
        }
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [client]);

  const source = sources.find((one) => one.id === selected);
  if (source === undefined) {
    return null;
  }
  const importing = outcome.kind === 'importing';
  const run = () => {
    if (importing) {
      return;
    }
    setOutcome({ kind: 'importing' });
    client
      .callControl(IMPORT_RUN, { source: source.id })
      .then(
        (answer) => answer as ImportResult,
        (): ImportResult => ({ imported: false }),
      )
      .then((result) =>
        setOutcome(
          result.imported ? { kind: 'imported', sites: result.sites } : { kind: 'failed' },
        ),
      );
  };
  return (
    <SettingsRow title={IMPORT_TITLE} description={IMPORT_HINT} htmlFor={field}>
      <div className="ba-import ba-below" data-browser-import>
        <div className="ba-import-controls">
          <Select<string>
            id={field}
            value={source.id}
            options={sources.map((one) => ({ value: one.id, label: one.name }))}
            disabled={importing}
            popupMatchSelectWidth={false}
            data-browser-import-source
            onChange={(next) => {
              setSelected(next);
              setOutcome({ kind: 'idle' });
            }}
          />
          <Button
            type="primary"
            data-browser-import-run
            loading={importing}
            aria-busy={importing}
            onClick={run}
          >
            {IMPORT_ACTION}
          </Button>
        </div>
        <p className="ba-import-note">{importCloseHintOf(source.name)}</p>
        <ImportOutcome outcome={outcome} browser={source.name} />
      </div>
    </SettingsRow>
  );
}
