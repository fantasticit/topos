import { Alert, Button, Card, Input, Select } from 'antd';
import { Puzzle, Search } from 'lucide-react';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { UiServices } from '@topos/ui-extension';
import { createSkillController, type SkillEntry } from './skill-controller.js';
import { SkillInstaller } from './SkillInstaller.js';
import { SkillEditor } from './SkillEditor.js';
import { RemoveControl } from './RemoveControl.js';
import { DormantSkills } from './DormantSkills.js';
import styles from './app-panes.module.css';

/** 延续目录迁移前的身份色，同名技能在不同会话中保持一致。 */
function skillTone(name: string): string {
  const tones = ['blue', 'violet', 'teal', 'amber', 'green', 'cyan'];
  let hash = 0;
  for (const char of name) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 1_000_003;
  }
  return tones[hash % tones.length] ?? 'slate';
}

function SkillCard(props: {
  item: SkillEntry;
  open?: ((name: string) => void) | undefined;
  remove?: ((name: string) => Promise<void>) | undefined;
}) {
  const { item } = props;
  return (
    <Card
      className={styles.card ?? ''}
      data-connector-card="true"
      data-connector-kind="skill"
      data-asset-id={item.name}
      data-asset-description={item.description}
      role={props.open === undefined ? undefined : 'button'}
      tabIndex={props.open === undefined ? undefined : 0}
      onClick={() => props.open?.(item.name)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          props.open?.(item.name);
        }
      }}
    >
      {item.removable === true && props.remove !== undefined ? (
        <RemoveControl
          id={item.name}
          label={`技能 ${item.name}`}
          scope="asset"
          message={
            item.origin === 'workspace'
              ? '删除后将移除当前工作区中的这份技能。若存在同名的用户级或内置版本，删除后会重新显示该版本。'
              : '删除后将从本机移除这份用户技能。若存在同名的内置版本，删除后会重新显示内置版本。'
          }
          onConfirm={() => props.remove?.(item.name) ?? Promise.resolve(false)}
        />
      ) : null}
      <span className={styles.skillIcon} data-tone={skillTone(item.name)} aria-hidden>
        <Puzzle size={16} />
      </span>
      <span className={styles.assetName}>{item.name}</span>
      {item.description === undefined ? null : (
        <span className={styles.assetSummary}>{item.description}</span>
      )}
    </Card>
  );
}
export function SkillCatalog(props: {
  items: readonly SkillEntry[];
  onOpen?: ((name: string) => void) | undefined;
  onRemove?: ((name: string) => Promise<void>) | undefined;
}) {
  return (
    <div className={styles.grid}>
      {props.items.map((item) => (
        <SkillCard key={item.name} item={item} open={props.onOpen} remove={props.onRemove} />
      ))}
    </div>
  );
}
export function SkillPane(props: { services: UiServices; workspaceId: string }) {
  const controller = useMemo(
    () =>
      props.services.control === undefined
        ? undefined
        : createSkillController(props.services.control, props.workspaceId),
    [props.services.control, props.workspaceId],
  );
  if (controller === undefined) {
    return <Alert type="warning" title="后台服务尚未连接，暂时无法管理技能。" />;
  }
  return (
    <>
      <DormantSkills services={props.services} workspaceId={props.workspaceId} />
      <ConnectedSkillPane services={props.services} controller={controller} />
    </>
  );
}
function ConnectedSkillPane(props: {
  services: UiServices;
  controller: ReturnType<typeof createSkillController>;
}) {
  const { controller } = props;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const [query, setQuery] = useState('');
  const [origin, setOrigin] = useState('all');
  const [installing, setInstalling] = useState(false);
  const [editing, setEditing] = useState<{ name: string; body: string }>();
  const [error, setError] = useState('');
  useEffect(() => {
    void controller.refresh().catch(() => undefined);
  }, [controller]);
  const needle = query.trim().toLowerCase();
  const skills = snapshot.skills.filter(
    (skill) =>
      (origin === 'all' ||
        (origin === 'builtin' ? skill.origin === undefined : skill.origin === origin)) &&
      (skill.name.toLowerCase().includes(needle) ||
        (skill.description ?? '').toLowerCase().includes(needle)),
  );
  const open = (name: string): void => {
    void controller.read(name).then(
      (body) => setEditing({ name, body }),
      (failure: unknown) => setError(String(failure)),
    );
  };
  return (
    <section data-skill-pane="true" className={styles.skillPane}>
      <div className={styles.tools} data-catalog-tools="true">
        <div className={styles.toolsActions}>
          <span data-skill-installed={snapshot.skills.length} className={styles.installed}>
            已安装 {snapshot.skills.length}
          </span>
          <Button data-install-skill="true" onClick={() => setInstalling(true)}>
            安装技能
          </Button>
        </div>
        <div className={styles.toolsFilters}>
          <Input
            className={styles.toolsSearch}
            allowClear
            prefix={<Search size={14} />}
            aria-label="搜索技能"
            data-asset-search="true"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Select
            className={styles.originFilter ?? ''}
            aria-label="筛选技能来源"
            value={origin}
            options={[
              { value: 'all', label: '全部来源' },
              { value: 'builtin', label: '内置' },
              { value: 'user', label: '用户级' },
              { value: 'workspace', label: '工作区' },
            ]}
            onChange={setOrigin}
          />
        </div>
      </div>
      {(snapshot.error ?? error) === '' || (snapshot.error ?? error) === undefined ? null : (
        <Alert type="error" title={snapshot.error ?? error} />
      )}
      <SkillCatalog items={skills} onOpen={open} onRemove={controller.remove} />
      {skills.length === 0 ? (
        <div data-asset-empty="skill">没有符合条件的技能。请调整搜索词或筛选条件。</div>
      ) : null}
      {editing === undefined ? null : (
        <SkillEditor
          {...editing}
          services={props.services}
          onSave={(body) => controller.write(editing.name, body)}
          onClose={() => setEditing(undefined)}
        />
      )}
      <SkillInstaller
        open={installing}
        installed={snapshot.skills.map(({ name }) => name)}
        files={props.services.files}
        onInstall={controller.install}
        onClose={() => setInstalling(false)}
      />
    </section>
  );
}
