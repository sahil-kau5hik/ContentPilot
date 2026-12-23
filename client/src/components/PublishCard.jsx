import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, ImageOff, FileText } from 'lucide-react';
import * as publish from '../services/publishService.js';
import * as svc from '../services/campaignService.js';
import { errorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';
import { fmtDay, fmtTime, pad } from '../utils.js';
import StatusBadge from './StatusBadge.jsx';
import ChecksList from './ChecksList.jsx';
import PublishConfirmDialog from './PublishConfirmDialog.jsx';
import LinkedinPostDialog from './LinkedinPostDialog.jsx';
import LinkedinResolveDialog from './LinkedinResolveDialog.jsx';

const RESULT_TONE = { published: 'text-ok', failed: 'text-bad', uncertain: 'text-warn', error: 'text-bad', skipped: 'text-muted', blocked: 'text-warn', not_attempted: 'text-warn' };
const RESULT_LABEL = { published: 'Published', failed: 'Failed', uncertain: 'Result unknown', error: 'Error', skipped: 'Skipped', blocked: 'Not sent', not_attempted: 'Not sent' };

export default function PublishCard({ id, isToday, onChanged }) {
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [result, setResult] = useState(null); // last one-click result: { linkedin, github }
  const [dialog, setDialog] = useState(null); // 'publish' | 'li-post' | 'li-resolve'
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => publish.getStatus(id).then(setStatus).catch((e) => toast.error(errorMessage(e))), [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  if (!status) return <div className="card p-5 text-sm text-muted">Loading…</div>;
  const { item, campaign, readiness } = status;
  const { linkedin: li, github: gh } = readiness;
  const base = isToday ? "Publish Today's Content" : `Publish Day ${pad(item.dayNumber)}`;
  const runnable = [['LinkedIn', li], ['GitHub', gh]].filter(([, r]) => ['publish', 'retry'].includes(r.action));
  const finished = li.action === 'done' && gh.action === 'done';
  const label = runnable.length === 2 ? base : runnable.length === 1 ? `${base} (${runnable[0][0]} only)` : base;
  const retrying = runnable.some(([, r]) => r.action === 'retry');

  const refresh = async () => { await load(); onChanged?.(); };

  const run = async (fn, successFallback) => {
    setBusy(true);
    try {
      const out = await fn();
      return out;
    } catch (e) {
      toast.error(errorMessage(e) || successFallback);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const onPublish = async (key) => {
    const out = await run(() => publish.publishDay(id, key));
    setDialog(null);
    if (!out) return;
    setResult(out.results);
    const states = Object.values(out.results).map((r) => r.status);
    if (states.every((s) => ['published', 'skipped'].includes(s))) toast.success('Published');
    else toast.error('Some steps need attention. See the result below.');
    refresh();
  };

  const retryGithub = async () => {
    const out = await run(() => svc.uploadPdfToGithub(id));
    if (!out) return;
    setResult((r) => ({ ...(r || {}), github: out.result }));
    (out.result.status === 'published' ? toast.success : toast.error)(out.result.message);
    refresh();
  };

  const linkedinAction = async (fn) => {
    const out = await run(fn);
    if (!out) return setDialog(null);
    setResult((r) => ({ ...(r || {}), linkedin: out.result }));
    (out.result.status === 'published' ? toast.success : toast.error)(out.result.message);
    setDialog(out.result.status === 'uncertain' && dialog !== 'li-resolve' ? 'li-resolve' : null);
    refresh();
  };

  const panel = 'rounded-lg border border-line p-4';
  return (
    <section className="card">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
        <h2 className="font-semibold">{campaign.name} · Day {pad(item.dayNumber)}</h2>
        <span className={`text-sm ${isToday ? 'font-medium text-accent' : 'text-warn'}`}>
          {isToday ? 'Today' : `Scheduled ${fmtDay(item.scheduledDate)}`}
          {campaign.publishTime ? ` · ${fmtTime(campaign.publishTime)}` : ''}
        </span>
      </header>

      <div className="grid gap-4 p-5 md:grid-cols-2">
        <div className={panel}>
          <div className="mb-3 flex items-center justify-between"><h3 className="font-medium">LinkedIn</h3><StatusBadge status={item.linkedin.status} title={item.linkedin.error} /></div>
          <div className="mb-3 flex gap-3">
            {item.linkedin.imageUrl ? <img src={item.linkedin.imageUrl} alt="" className="h-16 w-16 shrink-0 rounded object-cover" /> : <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded bg-bg text-muted"><ImageOff className="h-4 w-4" /></div>}
            <p className="line-clamp-4 whitespace-pre-wrap text-sm">{item.linkedin.text || <span className="text-muted">No text yet</span>}</p>
          </div>
          {li.action !== 'done' && <ChecksList checks={li.checks} />}
          {item.linkedin.error && item.linkedin.status !== 'published' && <p className="mt-2 text-sm text-bad">{item.linkedin.error}</p>}
          {item.linkedin.postUrl && <a className="mt-2 inline-flex items-center gap-1 text-sm text-accent hover:underline" href={item.linkedin.postUrl} target="_blank" rel="noreferrer">View post <ExternalLink className="h-3.5 w-3.5" /></a>}
        </div>

        <div className={panel}>
          <div className="mb-3 flex items-center justify-between"><h3 className="font-medium">GitHub</h3><StatusBadge status={item.github.status} title={item.github.error} /></div>
          <p className="mb-1 flex items-center gap-2 text-sm"><FileText className="h-4 w-4 text-muted" />{item.github.pdfName || <span className="text-muted">No PDF yet</span>}</p>
          <p className="mb-3 break-all text-xs text-muted">{campaign.github.repo ? `${campaign.github.repo} @ ${campaign.github.branch || '?'} / ${[campaign.github.folder, `Day-${pad(item.dayNumber)}`].filter(Boolean).join('/')}` : 'No repository chosen on the campaign'}</p>
          {gh.action !== 'done' && <ChecksList checks={gh.checks} />}
          {item.github.error && item.github.status !== 'published' && <p className="mt-2 text-sm text-bad">{item.github.error}</p>}
          {item.github.fileUrl && <a className="mt-2 inline-flex items-center gap-1 text-sm text-accent hover:underline" href={item.github.fileUrl} target="_blank" rel="noreferrer">View file <ExternalLink className="h-3.5 w-3.5" /></a>}
        </div>
      </div>

      {result && (
        <div className="mx-5 mb-4 rounded-lg border border-line p-4" aria-live="polite">
          <h3 className="mb-2 text-sm font-medium">Result</h3>
          <ul className="space-y-1 text-sm">
            {[['LinkedIn', 'linkedin'], ['GitHub', 'github']].map(([name, k]) => result[k] && (
              <li key={k}><strong>{name}:</strong> <span className={RESULT_TONE[result[k].status]}>{RESULT_LABEL[result[k].status]}</span> <span className="text-muted">· {result[k].message}</span></li>
            ))}
          </ul>
        </div>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4">
        <div className="flex flex-wrap gap-2">
          {li.action === 'confirm' && <button className="btn-ghost" onClick={() => setDialog('li-resolve')} disabled={busy}>Confirm LinkedIn result</button>}
          {item.linkedin.status === 'failed' && li.action === 'retry' && <button className="btn-ghost" onClick={() => setDialog('li-post')} disabled={busy}>Retry LinkedIn only</button>}
          {item.github.status !== 'published' && ['failed', 'uncertain'].includes(item.github.status) && gh.action === 'retry' && <button className="btn-ghost" onClick={retryGithub} disabled={busy}>{item.github.status === 'uncertain' ? 'Check and retry GitHub only' : 'Retry GitHub only'}</button>}
        </div>
        <button className="btn-primary px-6 py-3 text-base" onClick={() => setDialog('publish')} disabled={busy || finished || runnable.length === 0}>
          {finished ? 'Published' : retrying && runnable.length ? label.replace('Publish', 'Publish / retry') : label}
        </button>
      </footer>
      {!finished && runnable.length === 0 && <p className="px-5 pb-4 text-right text-xs text-muted">Nothing can be sent yet. Fix the items marked above{li.action === 'confirm' ? ' or confirm the LinkedIn result' : ''}.</p>}

      {dialog === 'publish' && <PublishConfirmDialog status={status} isToday={isToday} busy={busy} onConfirm={onPublish} onCancel={() => setDialog(null)} />}
      {dialog === 'li-post' && <LinkedinPostDialog item={item} busy={busy} onCancel={() => setDialog(null)} onConfirm={() => linkedinAction(() => svc.postToLinkedin(id))} />}
      {dialog === 'li-resolve' && <LinkedinResolveDialog item={item} busy={busy} onCancel={() => setDialog(null)} onResolve={(body) => linkedinAction(() => svc.resolveLinkedin(id, body))} />}
    </section>
  );
}
