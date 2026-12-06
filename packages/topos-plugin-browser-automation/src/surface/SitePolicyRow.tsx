/**
 * 「网站访问审批」一行（U33）：在「已授权的网站」上方，一张独立的卡。说明随所选项变。
 *
 * - 选了就保存，以后端答复为准；保存在途时下拉禁用、不重复发起。
 * - 保存失败由页面按保存失败提示，下拉回到保存前的值（值只来自后端答复）。
 */
import { useId, useState } from 'react';
import { Select } from 'antd';
import { SettingsRow } from '@topos/ui/v6.js';
import { SITE_POLICIES, type SitePolicy } from '../site-policy.js';
import { SITE_POLICY_OPTIONS, SITE_POLICY_TITLE } from './browser-status.js';

const OPTIONS = SITE_POLICIES.map((value) => ({
  value,
  label: SITE_POLICY_OPTIONS[value].label,
}));

export function SitePolicyRow(props: {
  readonly policy: SitePolicy;
  /** 保存；失败时拒绝。 */
  readonly onSave: (policy: SitePolicy) => Promise<unknown>;
}) {
  const field = useId();
  const [saving, setSaving] = useState(false);
  const change = (next: SitePolicy) => {
    if (saving || next === props.policy) {
      return;
    }
    setSaving(true);
    props
      .onSave(next)
      .catch(() => undefined)
      .finally(() => setSaving(false));
  };
  return (
    <div className="ba-card" data-wallpaper-surface data-browser-site-policy={props.policy}>
      <SettingsRow
        title={SITE_POLICY_TITLE}
        description={SITE_POLICY_OPTIONS[props.policy].hint}
        htmlFor={field}
      >
        {/* 窄宽度时与本页其它控件一样换到说明下方（`.ba-below`）。 */}
        <div className="ba-below">
          <Select<SitePolicy>
            id={field}
            className="ba-site-policy-select"
            value={props.policy}
            options={OPTIONS}
            disabled={saving}
            aria-busy={saving}
            popupMatchSelectWidth={false}
            onChange={change}
          />
        </div>
      </SettingsRow>
    </div>
  );
}
