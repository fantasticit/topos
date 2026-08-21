import { Button, Card, Empty, Input } from 'antd';
import { Puzzle } from 'lucide-react';
import { useState } from 'react';

import { AgentIcon } from './AgentIcon.js';
import { expertIdentityOf, toneOfName } from './agent-identity.js';
import type { AssetKind } from './asset-commands.js';
import { featuredAssets, filterListedAssets } from './asset-catalog.js';
import type { ListedAsset } from './live-state.js';
import { cx } from './cx.js';
import styles from './app-panes.module.css';

export function CatalogTools(props: {
  tab: string;
  query: string;
  onQuery: (value: string) => void;
  installed: number;
  onAddSkill?: (() => void) | undefined;
  /**
   * 打开「上传压缩包装技能」的面板。**与手写一份是两件事**：那一档是从零写正文，
   * 这一档是把别人做好的一份装进来（用户绝大多数时候要的是后者）。
   * 宿主给不出安装能力就不摆——摆了就是一个点了必然失败的按钮。
   */
  onUploadSkill?: (() => void) | undefined;
}) {
  const searchable = props.tab === 'experts' || props.tab === 'skills';
  return (
    <div className={styles.tools}>
      {props.tab === 'skills' ? (
        <span data-skill-installed={String(props.installed)} className={styles.installed}>
          已安装 {props.installed}
        </span>
      ) : null}
      {props.tab === 'skills' && props.onAddSkill !== undefined ? (
        <Button
          type="default"
          htmlType="button"
          size="small"
          className={styles.toolBtn ?? ''}
          data-add-skill="true"
          onClick={props.onAddSkill}
        >
          添加技能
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
            data-asset-search="true"
            value={props.query}
            onChange={(event) => {
              props.onQuery(event.currentTarget.value);
            }}
          />
        </div>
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
}) {
  const [offset, setOffset] = useState(0);
  const featured = featuredAssets(props.items, offset);
  return (
    <div>
      {featured.length === 0 ? null : (
        <div className={styles.featured} data-skill-featured-strip="true">
          <div className={styles.featuredHead}>
            <Button
              type="default"
              htmlType="button"
              size="small"
              className={styles.toolBtn ?? ''}
              data-skill-shuffle="true"
              onClick={() => {
                setOffset((value) => value + 1);
              }}
            >
              换一批
            </Button>
          </div>
          <div className={styles.featuredRow}>
            {featured.map((item) => (
              <FeaturedCard key={item.name} item={item} {...openProp(props.onOpen)} />
            ))}
          </div>
        </div>
      )}
      <AssetGrid kind="skill" items={props.items} variant="skill" {...openProp(props.onOpen)} />
    </div>
  );
}

export function WorkflowGrid(props: {
  items: readonly ListedAsset[];
  onOpen?: ((kind: AssetKind, name: string) => void) | undefined;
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
}) {
  if (props.items.length === 0) {
    return <Empty data-testid="asset-empty" data-asset-empty={props.kind} />;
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

function FeaturedCard(props: {
  item: ListedAsset;
  onOpen?: ((kind: AssetKind, name: string) => void) | undefined;
}) {
  const { item } = props;
  return (
    <Card
      className={cx(
        styles.card,
        styles.featuredCard,
        props.onOpen === undefined ? undefined : styles.clickable,
      )}
      data-skill-featured={item.name}
      {...clickProp(props.onOpen, 'skill', item.name)}
    >
      <span className={styles.assetName}>{item.name}</span>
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

function clickProp(
  onOpen: ((kind: AssetKind, name: string) => void) | undefined,
  kind: AssetKind,
  name: string,
): { onClick?: () => void } {
  if (onOpen === undefined) {
    return {};
  }
  return {
    onClick: () => {
      onOpen(kind, name);
    },
  };
}
