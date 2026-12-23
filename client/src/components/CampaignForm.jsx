import { useState } from 'react';
import { errorMessage } from '../services/api.js';
import { fmtDay, fmtTime, localToday, toDateInput } from '../utils.js';
import GithubTarget from './GithubTarget.jsx';

function schedulePreview(startDate, durationDays, skipDays) {
  if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return [];
  const total = Math.max(1, Number(durationDays) || 1);
  const step = Math.max(0, Number(skipDays) || 0) + 1;
  const dateFor = (day) => {
    const d = new Date(`${startDate}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + (day - 1) * step);
    return fmtDay(d.toISOString());
  };
  const indices = [1, 2, 3].filter((n) => n <= total);
  if (total > 3) indices.push(total);
  return indices.map((day) => ({ day, date: dateFor(day) }));
}

export default function CampaignForm({ campaign, onSubmit, onCancel }) {
  const editing = !!campaign;
  const initialSkip = campaign?.skipDays || 0;
  const [form, setForm] = useState({
    name: campaign?.name || '',
    description: campaign?.description || '',
    startDate: campaign ? toDateInput(campaign.startDate) : localToday(),
    durationDays: campaign?.durationDays || 30,
    scheduleMode: initialSkip > 0 ? 'skip' : 'daily',
    skipDays: initialSkip > 0 ? initialSkip : 1,
    publishTime: campaign?.publishTime || '09:00',
    repo: campaign?.github?.repo || '',
    branch: campaign?.github?.branch || '',
    folder: campaign?.github?.folder || '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const effectiveSkip = form.scheduleMode === 'daily' ? 0 : Math.max(1, Number(form.skipDays) || 1);
  const preview = schedulePreview(form.startDate, form.durationDays, effectiveSkip);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    const payload = {
      name: form.name,
      description: form.description,
      startDate: form.startDate,
      skipDays: effectiveSkip,
      publishTime: form.publishTime,
      github: { repo: form.repo, branch: form.branch, folder: form.folder },
    };
    if (!editing) payload.durationDays = Number(form.durationDays);
    try {
      await onSubmit(payload);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="c-name">Campaign name</label>
          <input id="c-name" className="input" value={form.name} onChange={set('name')} required maxLength={120} />
        </div>
        <div>
          <label className="label" htmlFor="c-desc">Description (optional)</label>
          <input id="c-desc" className="input" value={form.description} onChange={set('description')} maxLength={1000} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="c-start">Start date</label>
          <input id="c-start" type="date" className="input" value={form.startDate} onChange={set('startDate')} required />
        </div>
        <div>
          <label className="label" htmlFor="c-days">Duration (days)</label>
          <input id="c-days" type="number" min={1} max={365} className="input" value={form.durationDays} onChange={set('durationDays')} disabled={editing} required />
        </div>
      </div>

      <fieldset className="space-y-2.5 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-medium">Publishing schedule</legend>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Publishing frequency">
          <button
            type="button"
            onClick={() => setForm((f) => ({ ...f, scheduleMode: 'daily' }))}
            aria-pressed={form.scheduleMode === 'daily'}
            className={`rounded-md border px-2.5 py-1.5 text-left text-sm transition-colors ${
              form.scheduleMode === 'daily' ? 'border-accent bg-accent/10 font-medium text-accent' : 'border-line text-muted hover:text-ink'
            }`}
          >
            Daily (no gaps)
          </button>
          <button
            type="button"
            onClick={() => setForm((f) => ({ ...f, scheduleMode: 'skip' }))}
            aria-pressed={form.scheduleMode === 'skip'}
            className={`rounded-md border px-2.5 py-1.5 text-left text-sm transition-colors ${
              form.scheduleMode === 'skip' ? 'border-accent bg-accent/10 font-medium text-accent' : 'border-line text-muted hover:text-ink'
            }`}
          >
            Skip days between posts
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {form.scheduleMode === 'skip' && (
            <div>
              <label className="label" htmlFor="c-skip">Days to skip in between</label>
              <input id="c-skip" type="number" min={1} max={30} className="input" value={form.skipDays} onChange={set('skipDays')} required />
              <p className="mt-1 text-xs text-muted">Next day publishes after skipping {effectiveSkip} day{effectiveSkip === 1 ? '' : 's'}.</p>
            </div>
          )}
          <div>
            <label className="label" htmlFor="c-time">Preferred publish time</label>
            <input id="c-time" type="time" className="input" value={form.publishTime} onChange={set('publishTime')} required />
            <p className="mt-1 text-xs text-muted">Target time for manual click (never auto-posts).</p>
          </div>
        </div>

        {preview.length > 0 && (
          <p className="rounded bg-bg px-2.5 py-1.5 text-xs text-muted">
            <strong className="text-ink">Schedule:</strong>{' '}
            {preview.slice(0, 3).map((p) => `Day ${p.day} (${p.date})`).join(' → ')}
            {preview.length > 3 ? ` → … → Day ${preview[3].day} (${preview[3].date})` : ''}
            {form.publishTime ? ` at ${fmtTime(form.publishTime)}` : ''}
          </p>
        )}
      </fieldset>
      {editing && <p className="-mt-1 text-xs text-muted">Duration is fixed once created. Changing start date or skip days reschedules unpublished days only.</p>}

      <fieldset className="rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-medium">GitHub target (optional)</legend>
        <GithubTarget value={{ repo: form.repo, branch: form.branch, folder: form.folder }} onChange={(v) => setForm((f) => ({ ...f, ...v }))} />
      </fieldset>

      {error && <p className="text-sm text-bad" role="alert">{error}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" className="btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Create campaign'}</button>
      </div>
    </form>
  );
}
