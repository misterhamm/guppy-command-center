import React from 'react';
import AskGuppyButton from './AskGuppyButton.jsx';
import { useStore } from '../../state/store.jsx';
import { EMAIL_GROUPS, gmailHref, taskEmailSources } from '../../lib/email.js';
import './email.css';

function localTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Not available';
  return new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}
export function GmailLinks({ sources = [] }) {
  const links = sources.filter(source => gmailHref(source.url));
  return <span className="email-links">{links.map((source, i) => <a key={source.url} href={gmailHref(source.url)} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>{i ? `Related email ${i + 1}` : 'Open in Gmail'} ↗</a>)}</span>;
}
export function TaskGmailLinks({ task }) {
  const { emailReview } = useStore();
  return <GmailLinks sources={taskEmailSources(task, emailReview)} />;
}
function EmailCard({ item, onOpenTask, row = false }) {
  const { completeEmail, emailCompleting, emailCompletionErrors, emailArchiveHistoryError } = useStore();
  const busy = !!emailCompleting[item.id];
  const error = emailCompletionErrors[item.id];
  const action = item.task ? 'Mark to-do done' : 'Check off email';
  const taskLink = item.task && <button type="button" className="email-text-button" onClick={() => onOpenTask(item.task.id)}>Already in To-do · {item.task.status} ↗</button>;
  return <article className={`email-card${row ? ' email-row' : ''}`} data-email-id={item.id}>
    <div className="email-card-top">
      <button type="button" className="email-check" disabled={busy} aria-label={`${action}: ${item.title}`} title={item.task ? 'Marks the linked Notion to-do Done. Gmail is unchanged.' : 'Closes this item in email triage. Gmail is unchanged.'} onClick={() => completeEmail(item)}>{busy ? '…' : '✓'}</button>
      <h3>{item.title}</h3>
      <span className={`email-bucket email-bucket-${item.bucket}`}>{EMAIL_GROUPS.find(([key]) => key === item.bucket)?.[1]}</span>
    </div>
    {error && <div className="email-check-error" role="alert">{error}</div>}
    {item.sender && <div className="email-meta email-sender">From: {item.sender}</div>}
    <p className="email-reason">{item.reason || 'Selected by the scheduled email review.'}</p>
    <div className="email-meta email-item-meta">
      {item.dueISO && <span>Due {item.dueISO}</span>}
      {item.updatedAt && <span>Identified {localTime(item.updatedAt)}</span>}
      {!row && taskLink}
    </div>
    <div className="email-card-links">
      <AskGuppyButton reference={{type:'email',id:item.id,title:item.title}}/>
      {row && taskLink}
      <button type="button" className="email-archive-button" disabled={busy || emailArchiveHistoryError} aria-label={`Complete and archive: ${item.title}`} title="Completes this item and archives only its verified source messages. Read/unread stays unchanged." onClick={() => completeEmail(item, true)}>Complete &amp; archive</button>
      {item.sources?.some(source => gmailHref(source.url)) ? <GmailLinks sources={item.sources} /> : <div className="email-meta">Original Gmail link unavailable</div>}
    </div>
  </article>;
}

function ArchiveAttention() {
  const { emailArchiveActions, emailArchiveHistoryError, emailArchiveErrors, openArchiveHistory } = useStore();
  const needsAttention = emailArchiveActions.some(action => action.needsAttention || action.canRetry || action.status === 'undo_partial' || emailArchiveErrors[action.operationId]);
  if (!needsAttention && !emailArchiveHistoryError) return null;
  return <div className="email-warning email-archive-attention" role="status">
    <span>{emailArchiveHistoryError ? 'Archive history is unavailable. Ordinary check-off still works.' : 'Archive needs attention.'}</span>
    <button type="button" className="email-text-button" onClick={openArchiveHistory}>Review archive actions</button>
  </div>;
}
function ArchiveActivity() {
  const { emailArchiveActions, emailArchiveHistoryError, emailArchiveBusy, emailArchiveErrors, runEmailArchiveAction, refresh } = useStore();
  if (emailArchiveHistoryError) return <div className="email-warning email-archive-status" role="status">Archive history is unavailable. Ordinary check-off still works. <button type="button" className="email-text-button" onClick={() => refresh({ silent: true })}>Retry archive history</button></div>;
  if (!emailArchiveActions.length) return null;
  const attention = emailArchiveActions.some(action => action.needsAttention || action.canRetry || action.status === 'undo_partial' || emailArchiveErrors[action.operationId]);
  return <details className="email-archive-history">
    <summary>Recent archive actions ({emailArchiveActions.length}){attention ? ' · Needs attention' : ''}</summary>
    <section aria-label="Recent archive actions">
      {emailArchiveActions.map(action => <div className="email-archive-activity" key={action.operationId}>
        <div className="email-archive-activity-content">
          <strong>{action.title}</strong>
          <div>{action.status === 'undone' ? `${action.restoredCount} restored to Inbox. Completion unchanged.` : `${action.completed ? 'Completed. ' : 'Completion not confirmed. '}${action.archivedCount} archived${action.skippedCount ? ` · ${action.skippedCount} already out of Inbox` : ''}`}</div>
          <div className="email-meta">{localTime(action.updatedAt)}</div>
          {action.error && <div className="email-archive-warning" role="status">{action.error}</div>}
          {emailArchiveErrors[action.operationId] && <div className="email-check-error" role="alert">{emailArchiveErrors[action.operationId]}</div>}
        </div>
        <div className="email-archive-activity-buttons">
          {action.canRetry && <button type="button" className="email-text-button" disabled={emailArchiveBusy[action.operationId]} onClick={() => runEmailArchiveAction(action, 'retry')}>{action.completed ? 'Retry archive' : 'Retry complete & archive'}</button>}
          {action.canUndo && <button type="button" className="email-text-button" disabled={emailArchiveBusy[action.operationId]} onClick={() => runEmailArchiveAction(action, 'undo')}>Undo archive</button>}
          {emailArchiveBusy[action.operationId] && <span role="status">Saving…</span>}
        </div>
      </div>)}
    </section>
  </details>;
}

export default function EmailSection({ overview = false, onOpenTask }) {
  const { emailReview, emailError, emailLoading, emailItems, setView, refresh } = useStore();
  const reviewedAt = emailReview?.reviewedAt;
  const stale = reviewedAt && Date.now() - Date.parse(reviewedAt) > 36 * 60 * 60 * 1000;
  const items = overview ? emailItems.slice(0, 6) : emailItems;
  return <section className={`email-section ${overview ? 'email-overview' : 'email-full'}`} aria-label={overview ? 'Important email' : 'Email review'}>
    <div className="email-heading">
      <h2>{overview ? 'Important email' : 'Email'}</h2>
      {overview && <button type="button" className="email-text-button" onClick={() => setView('email')}>View all email →</button>}
    </div>
    <div className="email-review-meta">
      From scheduled email triage · Check off handled items
      {reviewedAt && <> · Last reviewed <time dateTime={reviewedAt}>{localTime(reviewedAt)}</time></>}
    </div>
    {!overview && <p className="email-explainer">The ✓ completes the item without changing Gmail. Complete &amp; archive also removes its verified source messages from Inbox, preserving read/unread. Undo archive restores those messages without reopening the task.</p>}
    <ArchiveAttention />
    {emailLoading && !emailReview && <p role="status">Loading email review…</p>}
    {emailError && <div className="email-warning" role="status">Email review unavailable. {emailReview ? 'Showing the last loaded findings; they may be out of date.' : 'This does not mean your inbox is clear.'} <button type="button" className="email-text-button" onClick={() => refresh({ silent: true })}>Retry email review</button></div>}
    {stale && <div className="email-warning" role="status">The last email review is over 36 hours old. Newer mail may not be reflected here.</div>}
    {emailReview?.pending && <div className="email-warning" role="status">Triage has an unfinished run. Findings may be partial; the timestamp is the last completed scan.</div>}
    {emailReview && !emailError && !emailItems.length && <p className="email-empty">No open curated email items. This is not an all-clear for unreviewed inbox history.</p>}
    {overview ? <div className="email-cards">{items.map(item => <EmailCard key={item.id} item={item} onOpenTask={onOpenTask} />)}</div> : EMAIL_GROUPS.map(([key, label]) => {
      const group = items.filter(item => item.bucket === key);
      return <section key={key} className="email-group" aria-label={label}>
        <h3 className="email-group-heading">{label} <span>{group.length}</span></h3>
        {group.length ? <div className="email-cards">{group.map(item => <EmailCard key={item.id} item={item} onOpenTask={onOpenTask} row />)}</div> : <p className="email-empty">{emailLoading || emailError ? 'Review data unavailable.' : 'None in the current curated list.'}</p>}
      </section>;
    })}
    {overview && emailItems.length > items.length && <button type="button" className="email-text-button email-more" onClick={() => setView('email')}>See all {emailItems.length} curated items →</button>}
    {emailReview && !overview && <div className="email-review-meta">Last scan: {localTime(emailReview.scanStart)} to {localTime(emailReview.scanEnd)}. Includes previously identified items whose completion is not confirmed.</div>}
    {!overview && <ArchiveActivity />}
  </section>;
}
