import { useState } from 'react';
import { Button } from 'antd';

import { AgentIcon } from './AgentIcon.js';
import { expertIdentityOf } from './agent-identity.js';
import { processState } from './ProcessCard.js';
import type { DispatchedExpert } from './team-experts.js';
import styles from './team-board.module.css';

/*
 * 数据形状住在 `team-board-data.ts`，**这里只再导出一次**：调用点分两类，一类要画它、
 * 一类只要认它的形状，而后者不该为此把整条组件链拖进自己的模块图（见那份文件的说明）。
 * 已经从这里取的地方不必跟着改导入。
 */
export { emptyBoard } from './team-board-data.js';
export type { BoardEntry, TeamBoardData } from './team-board-data.js';

import type { TeamBoardData } from './team-board-data.js';

/**
 * 派出去的专家**摆在黑板上面**。
 *
 * 黑板是"谁得出了什么结论"的账，它只在有人写的时候才有东西；而派出专家团这件事
 * 本身一个字都不往黑板上写——于是此前派完之后看板永远是空的。两段分开：上面是
 * 人（谁在飞、干什么、回来没有），下面是结论账。
 */
function ExpertRoster(props: { experts: readonly DispatchedExpert[] }) {
  if (props.experts.length === 0) {
    return null;
  }
  return (
    <section className={styles.roster} data-expert-roster="">
      {props.experts.map((expert) => (
        <article
          key={expert.id}
          className={styles.expert}
          data-expert-id={expert.id}
          data-expert-status={expert.status}
          data-tone={expertIdentityOf(expert.expert).tone}
        >
          <p className={styles.meta}>
            <span className={styles.expertFace} aria-hidden="true">
              <AgentIcon icon={expertIdentityOf(expert.expert).icon} size={15} />
            </span>
            {/* 内置专家显示中文名，用户自己写的原样显示标识。 */}
            <span className={styles.expertName}>{expertIdentityOf(expert.expert).label}</span>
            <span className={styles.topicTag}>{processState(expert.status)}</span>
          </p>
          <p className={styles.content}>{expert.task}</p>
        </article>
      ))}
    </section>
  );
}

export function TeamBoard(props: {
  board: TeamBoardData;
  experts?: readonly DispatchedExpert[] | undefined;
}) {
  const [topic, setTopic] = useState<string | undefined>(undefined);
  const entries =
    topic === undefined
      ? props.board.entries
      : props.board.entries.filter((entry) => entry.topic === topic);
  return (
    <div className={styles.board}>
      <ExpertRoster experts={props.experts ?? []} />
      <aside className={styles.topics}>
        {props.board.topics.map((item) => (
          <Button
            key={item}
            type="text"
            htmlType="button"
            block
            data-topic={item}
            className={(item === topic ? styles.topicActive : styles.topic) ?? ''}
            onClick={() => {
              setTopic(item);
            }}
          >
            {item}
          </Button>
        ))}
      </aside>
      <div className={styles.entries}>
        {entries.map((entry) => (
          <article
            key={entry.seq}
            data-entry-seq={String(entry.seq)}
            data-entry-at={String(entry.at)}
            data-tone={expertIdentityOf(entry.by).tone}
            className={styles.entry}
          >
            <p className={styles.meta}>
              {/* 落款也是一位专家：同名同色，一栏结论账里谁写的一眼看得出。 */}
              <span className={styles.expertFace} aria-hidden="true">
                <AgentIcon icon={expertIdentityOf(entry.by).icon} size={15} />
              </span>
              <span className={styles.expertName}>{expertIdentityOf(entry.by).label}</span>
              <span className={styles.topicTag}>{entry.topic}</span>
            </p>
            <p className={styles.content}>{entry.content}</p>
          </article>
        ))}
      </div>
    </div>
  );
}
