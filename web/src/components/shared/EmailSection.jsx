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
function EmailCard({ item, onOpenTask }) {
  return <article className="email-card" data-email-id={item.id}>
    <div className="email-card-top">
      <h3>{item.title}</h3>
      <span className={`email-bucket email-bucket-${item.bucket}`}>{EMAIL_GROUPS.find(([key]) => key === item.bucket)?.[1]}</span>
    </div>
    {item.sender && <div className="email-meta">From: {item.sender}</div>}
    <p>{item.reason || 'Selected by the scheduled email review.'}</p>
    <div className="email-meta">
      {item.dueISO && <span>Due {item.dueISO}</span>}
      {item.updatedAt && <span>Identified {localTime(item.updatedAt)}</span>}
      {item.task && <button type="button" className="email-text-button" onClick={() => onOpenTask(item.task.id)}>Already in To-do · {item.task.status} ↗</button>}
    </div>
    {item.sources?.some(source => gmailHref(source.url)) ? <GmailLinks sources={item.sources} /> : <div className="email-meta">Original Gmail link unavailable</div>}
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
      From scheduled email triage · Read-only
      {reviewedAt && <> · Last reviewed <time dateTime={reviewedAt}>{localTime(reviewedAt)}</time></>}
    </div>
    {!overview && <p className="email-explainer">One curated list from your scheduled triage, not another inbox. Action items link to existing to-dos. Retained marketing and unclassified holds are not treated as important.</p>}
    {emailLoading && !emailReview && <p role="status">Loading email review…</p>}
    {emailError && <div className="email-warning" role="status">Email review unavailable. {emailReview ? 'Showing the last loaded findings; they may be out of date.' : 'This does not mean your inbox is clear.'} <button type="button" className="email-text-button" onClick={() => refresh({ silent: true })}>Retry email review</button></div>}
    {stale && <div className="email-warning" role="status">The last email review is over 36 hours old. Newer mail may not be reflected here.</div>}
    {emailReview?.pending && <div className="email-warning" role="status">Triage has an unfinished run. Findings may be partial; the timestamp is the last completed scan.</div>}
    {emailReview && !emailError && !emailItems.length && <p className="email-empty">No open curated email items. This is not an all-clear for unreviewed inbox history.</p>}
    {overview ? <div className="email-cards">{items.map(item => <EmailCard key={item.id} item={item} onOpenTask={onOpenTask} />)}</div> : EMAIL_GROUPS.map(([key, label]) => {
      const group = items.filter(item => item.bucket === key);
      return <section key={key} className="email-group" aria-label={label}>
        <h3 className="email-group-heading">{label} <span>{group.length}</span></h3>
        {group.length ? <div className="email-cards">{group.map(item => <EmailCard key={item.id} item={item} onOpenTask={onOpenTask} />)}</div> : <p className="email-empty">{emailLoading || emailError ? 'Review data unavailable.' : 'None in the current curated list.'}</p>}
      </section>;
    })}
    {overview && emailItems.length > 5 && <button type="button" className="email-text-button email-more" onClick={() => setView('email')}>See all {emailItems.length} curated items →</button>}
    {emailReview && !overview && <div className="email-review-meta">Last scan: {localTime(emailReview.scanStart)} to {localTime(emailReview.scanEnd)}. Includes previously identified items whose completion is not confirmed.</div>}
  </section>;
}
