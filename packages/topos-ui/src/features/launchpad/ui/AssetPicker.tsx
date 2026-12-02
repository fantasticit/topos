import { Search as MagnifyingGlass, SlidersVertical as Sliders } from '../../../icons.js';
import { Button, Input } from '../../../illustrated/controls.js';
import type { ReactNode } from 'react';

import { matchingAssets, type LaunchpadAsset } from '../model/launchpad-asset.js';
import { toneOfName } from '../../../shared/lib/agent-identity.js';
import { cx } from '../../../shared/lib/cx.js';
import { AgentIcon } from '../../../shared/ui/AgentIcon.js';
import styles from './asset-picker.module.css';

/** 通用资产选择器；类型名称和管理文案由拥有该资产的插件提供。 */
export function AssetPicker(props: {
  assets: readonly LaunchpadAsset[];
  query: string;
  lifted?: boolean;
  nested?: boolean;
  kindLabel: string;
  manageLabel: string;
  renderAvatar?: ((asset: LaunchpadAsset) => ReactNode) | undefined;
  onQuery: (query: string) => void;
  onPick: (id: string) => void;
  onManage: () => void;
}) {
  const visible = matchingAssets(props.assets, props.query);
  return (
    <div
      className={cx(
        styles.panel,
        props.lifted === true && styles.lifted,
        props.nested === true && styles.nested,
      )}
      data-asset-menu="true"
    >
      <Input
        className={styles.search ?? ''}
        prefix={<MagnifyingGlass size={14} />}
        value={props.query}
        data-asset-search="true"
        onChange={(event) => {
          props.onQuery(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
          }
        }}
      />
      <div className={styles.list}>
        {visible.map((asset) => {
          const tone = toneOfName(asset.id);
          return (
            <Button
              key={`${asset.kind}:${asset.id}`}
              type="text"
              block
              className={styles.row ?? ''}
              data-asset-id={asset.id}
              data-asset-kind={asset.kind}
              onClick={() => {
                props.onPick(asset.id);
              }}
            >
              {props.renderAvatar?.(asset) ?? (
                <span className={styles.avatar} data-tone={tone} aria-hidden>
                  <AgentIcon icon="puzzle" size={15} />
                </span>
              )}
              <span className={styles.copy}>
                <span className={styles.name} data-asset-name={asset.id}>
                  {asset.displayName?.trim() || '未命名对象'}
                </span>
                {asset.summary === undefined ? null : (
                  <span className={styles.summary} data-asset-summary="true">
                    {asset.summary}
                  </span>
                )}
              </span>
              <span className={styles.kind} data-tone={tone}>
                {props.kindLabel}
              </span>
            </Button>
          );
        })}
      </div>
      <div className={styles.footer}>
        <Button
          type="text"
          htmlType="button"
          data-asset-manage="true"
          icon={<Sliders size={14} />}
          onClick={props.onManage}
        >
          {props.manageLabel}
        </Button>
      </div>
    </div>
  );
}
