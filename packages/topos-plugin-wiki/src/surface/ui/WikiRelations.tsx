/**
 * 一页的**关系线索**：它从哪儿来、谁引用它、它链接到哪儿。
 *
 * 这一块搬过两次（右侧常驻栏 → 正文末尾 → 工具行里的下拉），理由都写在
 * `wiki-pane.module.css` 的 `.relationsPanel` 那一段。抽成单独一份是因为
 * `WikiPane.tsx` 顶到了本仓 500 行的上限，而它本来就自成一块：
 * 输入是快照与当前页，输出是几串可点的链接，与阅读那一路没有共享状态。
 */
import { Button } from '@topos/ui/controls.js';
import { Sparkle } from '@phosphor-icons/react';

import { type WikiPage, type WikiSnapshot } from '@topos/plugin-wiki/browser';
import styles from './wiki-pane.module.css';

export function WikiRelations(props: {
  snapshot: WikiSnapshot;
  page: WikiPage | undefined;
  onSelect: (path: string) => void;
  onAsk: () => void;
}) {
  const outgoing = props.snapshot.links.filter((link) => link.from === props.page?.path);
  const incoming = props.snapshot.links.filter((link) => link.to === props.page?.path);
  const renderLinks = (paths: readonly string[]) =>
    [...new Set(paths)].map((path) => (
      <Button type="text" key={path} onClick={() => props.onSelect(path)}>
        {props.snapshot.pages.find((page) => page.path === path)?.title ?? path}
      </Button>
    ));
  const sources = outgoing.flatMap((link) =>
    link.to?.startsWith('raw/') === true ? [link.to] : [],
  );
  return (
    <aside className={styles.relations} aria-label="页面关系">
      {/*
       * **每一组自己一个盒子。**
       *
       * 这里原先是一串平铺的 `h3` 与链接，靠顺序表达"谁属于哪一组"——在纵向单栏里
       * 勉强读得通，一改成多栏栅格就散了：每个孩子各占一格，标题与它的内容落进不同的
       * 行列，屏幕上是「来源资料 …… 引用此页 …… 链接到」与内容互相穿插。
       * 分组是**结构**，得由 DOM 表达，不能指望布局替它记住。
       */}
      <div className={styles.relationGroup}>
        <h3>来源资料</h3>
        {sources.length === 0 ? <p>此页没有可跳转的来源链接。</p> : renderLinks(sources)}
      </div>
      <div className={styles.relationGroup}>
        <h3>引用此页</h3>
        {incoming.length === 0 ? (
          <p>还没有页面链接到这里。</p>
        ) : (
          renderLinks(incoming.map((link) => link.from))
        )}
      </div>
      <div className={styles.relationGroup}>
        <h3>链接到</h3>
        {outgoing.some((link) => link.to !== null && !link.to.startsWith('raw/')) ? null : (
          <p>此页还没有链接到别的页面。</p>
        )}
        {renderLinks(
          outgoing.flatMap((link) =>
            link.to !== null && !link.to.startsWith('raw/') ? [link.to] : [],
          ),
        )}
        {outgoing
          .filter((link) => link.to === null)
          .map((link, index) => (
            <p key={index}>未创建：{link.target}</p>
          ))}
      </div>
      <Button icon={<Sparkle size={14} />} onClick={props.onAsk}>
        围绕此页提问
      </Button>
    </aside>
  );
}
