import type { GuiRow } from './transcript-model.js';
import styles from './request-card.module.css';

export function RequestCard(props: { row: GuiRow; pending: boolean }) {
  const type = props.row.requestType ?? 'unknown';
  return (
    <article
      className={styles.card}
      data-request={props.row.id}
      data-request-type={type}
      {...(props.pending ? { 'data-request-status': 'pending' } : {})}
    >
      <RequestBody row={props.row} />
    </article>
  );
}

function RequestBody(props: { row: GuiRow }) {
  const row = props.row;
  if (row.requestType === 'input') {
    return (
      <div className={styles.body}>
        {row.preview === undefined ? null : <span>{row.preview}</span>}
        {row.choiceIds?.map((id) => (
          <span key={id} data-request-choice={id} className={styles.choice} />
        ))}
      </div>
    );
  }
  return (
    <div className={styles.body}>
      {row.toolName === undefined ? null : <span>{row.toolName}</span>}
      {row.violationKind === undefined ? null : <span>{row.violationKind}</span>}
      {row.enforcedBy === undefined ? null : <span data-request-enforced={row.enforcedBy} />}
    </div>
  );
}
