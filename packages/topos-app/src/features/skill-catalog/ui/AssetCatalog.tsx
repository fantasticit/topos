import { Button, Card, Input, Select } from 'antd';
import { Puzzle, Search, Wrench } from 'lucide-react';
import type { KeyboardEvent } from 'react';

import { type AssetKind } from '@/features/skill-catalog/model/asset-types.js';
import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import styles from '@/shared/ui/panes.module.css';
import { expertIdentityOf, toneOfName } from '../../../shared/lib/agent-identity.js';
import { cx } from '../../../shared/lib/cx.js';
import { AgentIcon } from '../../../shared/ui/AgentIcon.js';
import { EmptyState } from '../../../shared/ui/EmptyState.js';
import { RemoveControl } from '../../../shared/ui/RemoveControl.js';
import { filterListedAssets } from '../model/asset-catalog.js';

export function CatalogTools(props: {
  tab: string;
  query: string;
  onQuery: (value: string) => void;
  origin: 'all' | 'builtin' | 'user' | 'workspace';
  onOrigin: (value: 'all' | 'builtin' | 'user' | 'workspace') => void;
  installed: number;
  /**
   * 打开「上传压缩包装技能」的面板。
   *
   * **这里曾经还有一格「添加技能」**（从零手写一份正文）。撤了：技能是攒出来或者
   * 装进来的，在这一页手写一份空的几乎没人用，而两条入口并排摆着，用户每次都要
   * 先分辨"添加"和"安装"差在哪。编辑器本身没撤——点已有那张卡照样打得开。
   *
   * 宿主给不出安装能力就不摆——摆了就是一个点了必然失败的按钮。
   */
  onUploadSkill?: (() => void) | undefined;
  /**
   * 插件页那一格「开发插件」。
   *
   * 摆在这条工具带上而不是内容区顶部：**每一页的动作都归页签行这一条**。
   * 它此前自成一条只有一个按钮的横杠落在分割线下面，白吃一屏高度，还让同一页上
   * 出现了两条工具带。
   */
  onDevelopPlugin?: (() => void) | undefined;
}) {
  const searchable = props.tab === 'experts' || props.tab === 'skills';
  return (
    <div className={styles.tools} data-catalog-tools="true">
      {props.tab === 'skills' ? (
        <span data-skill-installed={String(props.installed)} className={styles.installed}>
          已安装 {props.installed}
        </span>
      ) : null}
      {props.tab === 'plugins' && props.onDevelopPlugin !== undefined ? (
        <Button
          type="default"
          htmlType="button"
          size="small"
          className={styles.toolBtn ?? ''}
          icon={<Wrench size={14} />}
          data-plugin-develop="true"
          onClick={props.onDevelopPlugin}
        >
          开发插件
        </Button>
      ) : null}
      {props.tab === 'skills' && props.onUploadSkill !== undefined ? (
        <Button
          type="default"
          htmlType="button"
          size="small"
          className={styles.toolBtn ?? ''}
          data-install-skill="true"
          onClick={props.onUploadSkill}
        >
          安装技能
        </Button>
      ) : null}
      {searchable ? (
        <div className={styles.toolsSearch}>
          <Input
            allowClear
            prefix={<Search size={14} />}
            placeholder={props.tab === 'skills' ? '搜索技能' : '搜索专家'}
            aria-label={props.tab === 'skills' ? '搜索技能' : '搜索专家'}
            data-asset-search="true"
            value={props.query}
            onChange={(event) => {
              props.onQuery(event.currentTarget.value);
            }}
          />
        </div>
      ) : null}
      {props.tab === 'skills' ? (
        <Select
          className={styles.originFilter ?? ''}
          aria-label="筛选技能来源"
          value={props.origin}
          options={[
            { value: 'all', label: '全部来源' },
            { value: 'builtin', label: '内置' },
            { value: 'user', label: '用户级' },
            { value: 'workspace', label: '工作区' },
          ]}
          onChange={props.onOrigin}
        />
      ) : null}
    </div>
  );
}

export function ExpertGrid(props: {
  items: readonly ListedAsset[];
  onOpen?: ((kind: AssetKind, name: string) => void) | undefined;
}) {
  return (
    <AssetGrid kind="expert" items={props.items} variant="expert" {...openProp(props.onOpen)} />
  );
}

export function SkillCatalog(props: {
  items: readonly ListedAsset[];
  onOpen?: ((kind: AssetKind, name: string) => void) | undefined;
  onRemove?: ((kind: AssetKind, name: string) => Promise<boolean | void>) | undefined;
}) {
  /*
   * **这里此前有一条「精选」**：把带描述的前四条又摆一遍，配一个「换一批」。撤掉的
   * 理由是它与下面那张网格摆的是同一批东西——用户看到的是前四个技能各印两张卡。
   *
   * 一屏里每个技能只出现一次这件事有用例按**出现次数**钉着（不是按标记名，那样换个
   * 名字就恒真了）。要再做「精选」的话，它得先回答"凭什么这几条值得占两倍面积"，
   * 而按"有没有写描述"排显然不是那个答案。
   */
  return (
    <AssetGrid
      kind="skill"
      items={props.items}
      variant="skill"
      {...openProp(props.onOpen)}
      {...removeProp(props.onRemove)}
    />
  );
}

export function WorkflowGrid(props: {
  items: readonly ListedAsset[];
  onOpen?: ((kind: AssetKind, name: string) => void) | undefined;
  onRemove?: ((kind: AssetKind, name: string) => Promise<boolean | void>) | undefined;
}) {
  return (
    <AssetGrid kind="workflow" items={props.items} variant="plain" {...openProp(props.onOpen)} />
  );
}

export function catalogItemsOf(
  experts: readonly ListedAsset[],
  skills: readonly ListedAsset[],
  workflows: readonly ListedAsset[],
  query: string,
): {
  experts: readonly ListedAsset[];
  skills: readonly ListedAsset[];
  workflows: readonly ListedAsset[];
} {
  return {
    experts: filterListedAssets(experts, query),
    skills: filterListedAssets(skills, query),
    workflows: filterListedAssets(workflows, query),
  };
}

function AssetGrid(props: {
  kind: AssetKind;
  items: readonly ListedAsset[];
  variant: 'expert' | 'skill' | 'plain';
  onOpen?: ((kind: AssetKind, name: string) => void) | undefined;
  onRemove?: ((kind: AssetKind, name: string) => Promise<boolean | void>) | undefined;
}) {
  if (props.items.length === 0) {
    const labels: Record<AssetKind, string> = { skill: '技能', expert: '专家', workflow: '工作流' };
    const label = labels[props.kind];
    return (
      <div data-testid="asset-empty" data-asset-empty={props.kind}>
        <EmptyState
          title={`没有符合条件的${label}`}
          description="请调整搜索词或筛选条件；清除筛选后可查看当前工作区中的全部内容。"
        />
      </div>
    );
  }
  return (
    <div className={props.variant === 'expert' ? styles.expertGrid : styles.grid}>
      {props.items.map((item) => (
        <AssetCard
          key={item.name}
          kind={props.kind}
          item={item}
          variant={props.variant}
          {...openProp(props.onOpen)}
          {...removeProp(props.onRemove)}
        />
      ))}
    </div>
  );
}

function AssetCard(props: {
  kind: AssetKind;
  item: ListedAsset;
  variant: 'expert' | 'skill' | 'plain';
  onOpen?: ((kind: AssetKind, name: string) => void) | undefined;
  onRemove?: ((kind: AssetKind, name: string) => Promise<boolean | void>) | undefined;
}) {
  const { item } = props;
  return (
    <Card
      className={cx(styles.card, props.onOpen === undefined ? undefined : styles.clickable)}
      data-connector-card="true"
      data-connector-kind={props.kind}
      data-asset-id={item.name}
      {...(item.description === undefined ? {} : { 'data-asset-description': item.description })}
      {...clickProp(props.onOpen, props.kind, item.name)}
    >
      {item.removable === true && props.onRemove !== undefined ? (
        <RemoveControl
          id={item.name}
          label={`技能 ${item.name}`}
          scope="asset"
          message={
            item.origin === 'workspace'
              ? '删除后将移除当前工作区中的这份技能。若存在同名的用户级或内置版本，删除后会重新显示该版本。'
              : '删除后将从本机移除这份用户技能。若存在同名的内置版本，删除后会重新显示内置版本。'
          }
          onConfirm={() => props.onRemove?.(props.kind, item.name) ?? Promise.resolve(false)}
        />
      ) : null}
      {props.variant === 'expert' ? (
        /*
         * 专家的脸：**图标 + 自己那一档颜色**，不再是一个灰圈里的首字母。
         * 内置的五位各有各的图标（望远镜、清单树、核对板……），用户自己写的按名字
         * 定色、给一个通用机器人——那也比五个一模一样的灰圈说得更多。
         */
        <span
          className={styles.avatar}
          data-asset-avatar="true"
          data-tone={expertIdentityOf(item.name).tone}
        >
          <AgentIcon icon={expertIdentityOf(item.name).icon} size={18} />
        </span>
      ) : null}
      {props.variant === 'skill' ? (
        <span className={styles.skillIcon} data-tone={toneOfName(item.name)} aria-hidden>
          <Puzzle size={16} />
        </span>
      ) : null}
      <span className={styles.assetName}>
        {props.variant === 'expert' ? expertIdentityOf(item.name).label : item.name}
      </span>
      {props.variant === 'expert' && expertIdentityOf(item.name).label !== item.name ? (
        // 中文名之外仍要露出标识：那是他拿去写配置、去搜的那个词。
        <span className={styles.assetId}>{item.name}</span>
      ) : null}
      {item.description === undefined ? null : (
        <span className={styles.assetSummary}>{item.description}</span>
      )}
    </Card>
  );
}

function openProp(onOpen: ((kind: AssetKind, name: string) => void) | undefined): {
  onOpen?: (kind: AssetKind, name: string) => void;
} {
  return onOpen === undefined ? {} : { onOpen };
}

function removeProp(
  onRemove: ((kind: AssetKind, name: string) => Promise<boolean | void>) | undefined,
): { onRemove?: (kind: AssetKind, name: string) => Promise<boolean | void> } {
  return onRemove === undefined ? {} : { onRemove };
}

function clickProp(
  onOpen: ((kind: AssetKind, name: string) => void) | undefined,
  kind: AssetKind,
  name: string,
): {
  onClick?: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  role?: 'button';
  tabIndex?: 0;
} {
  if (onOpen === undefined) {
    return {};
  }
  return {
    onClick: () => {
      onOpen(kind, name);
    },
    onKeyDown: (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') {
        return;
      }
      event.preventDefault();
      onOpen(kind, name);
    },
    role: 'button',
    tabIndex: 0,
  };
}
