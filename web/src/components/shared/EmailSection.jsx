import React from 'react';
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
  const { completeEmail, emailCompleting, emailCompletionErrors } = useStore();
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
      {row && taskLink}
      {item.sources?.some(source => gmailHref(source.url)) ? <GmailLinks sources={item.sources} /> : <div className="email-meta">Original Gmail link unavailable</div>}
    </div>
  </article>;
}

export default function EmailSection({ overview = false, onOpenTask }) {
  const { emailReview, emailError, emailLoading, emailItems, setView, refresh } = useStore();
  const reviewedAt = emailReview?.reviewedAt;
  const stale = reviewedAt && Date.now() - Date.parse(reviewedAt) > 36 * 60 * 60 * 1000;
  const items = overview ? emailItems.slice(0, 5) : emailItems;
  return <section className={`email-section ${overview ? 'email-overview' : 'email-full'}`} aria-label={overview ? 'Important email' : 'Email review'}>
    <div className="email-heading">
      <h2>{overview ? 'Important email' : 'Email'}</h2>
      {overview && <button type="button" className="email-text-button" onClick={() => setView('email')}>View all email →</button>}
    </div>
    <div className="email-review-meta">
      From scheduled email triage · Check off handled items
      {reviewedAt && <> · Last reviewed <time dateTime={reviewedAt}>{localTime(reviewedAt)}</time></>}
    </div>
    {!overview && <p className="email-explainer">Check off an action to mark its linked to-do Done; check off other items to close them in triage. Gmail is not marked read or archived. Retained marketing and unclassified holds are not treated as important.</p>}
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
    {overview && emailItems.length > 5 && <button type="button" className="email-text-button email-more" onClick={() => setView('email')}>See all {emailItems.length} curated items →</button>}
    {emailReview && !overview && <div className="email-review-meta">Last scan: {localTime(emailReview.scanStart)} to {localTime(emailReview.scanEnd)}. Includes previously identified items whose completion is not confirmed.</div>}
  </section>;
}
