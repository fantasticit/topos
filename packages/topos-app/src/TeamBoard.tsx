import { useState } from 'react';
import { Button } from 'antd';

import styles from './team-board.module.css';

export interface BoardEntry {
  readonly seq: number;
  readonly by: string;
  readonly topic: string;
  readonly content: string;
  readonly at: number;
}

export interface TeamBoardData {
  readonly topics: readonly string[];
  readonly entries: readonly BoardEntry[];
}

export function emptyBoard(): TeamBoardData {
  return { topics: [], entries: [] };
}

export function TeamBoard(props: { board: TeamBoardData }) {
  const [topic, setTopic] = useState<string | undefined>(undefined);
  const entries =
    topic === undefined
      ? props.board.entries
      : props.board.entries.filter((entry) => entry.topic === topic);
  return (
    <div className={styles.board}>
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
            className={styles.entry}
          >
            <p className={styles.meta}>
              {entry.by}
              <span className={styles.topicTag}>{entry.topic}</span>
            </p>
            <p className={styles.content}>{entry.content}</p>
          </article>
        ))}
      </div>
    </div>
  );
}
