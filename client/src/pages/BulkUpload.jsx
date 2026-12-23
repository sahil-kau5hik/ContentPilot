import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, FileArchive, XCircle } from 'lucide-react';
import * as svc from '../services/campaignService.js';
import { errorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';

const MAX_ZIP = 100 * 1024 * 1024;
const FIELD = { text: 'Text', image: 'Image', pdf: 'PDF', manifest: 'Manifest' };
const fmtSize = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

const EXAMPLE = `{
  "days": [
    { "day": 1, "text": "Day-01/post.txt", "image": "Day-01/image.jpg", "pdf": "Day-01/solution.pdf" },
    { "day": 2, "text": "Day-02/post.txt", "image": "Day-02/image.jpg", "pdf": "Day-02/solution.pdf" }
  ]
}`;

export default function BulkUpload() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [campaigns, setCampaigns] = useState(null);
  const [file, setFile] = useState(null);
  const [report, setReport] = useState(null); // {valid, errors, warnings, summary}
  const [result, setResult] = useState(null);
  const [progress, setProgress] = useState(null); // null | 0-100
  const [busy, setBusy] = useState(null); // 'check' | 'upload'
  const input = useRef(null);

  useEffect(() => {
    svc.listCampaigns().then(setCampaigns).catch((e) => toast.error(errorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const campaignId = params.get('campaign') || campaigns?.[0]?._id;
  const campaign = campaigns?.find((c) => c._id === campaignId);

  const reset = () => { setReport(null); setResult(null); setProgress(null); };
  const chooseFile = (e) => {
    const f = e.target.files[0];
    reset();
    if (f && f.size > MAX_ZIP) {
      toast.error('That ZIP is larger than 100 MB');
      e.target.value = '';
      return setFile(null);
    }
    setFile(f || null);
  };

  const check = async () => {
    setBusy('check'); reset();
    try {
      setReport(await svc.validateZip(campaignId, file));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const upload = async () => {
    setBusy('upload'); setResult(null); setProgress(0);
    try {
      const r = await svc.bulkUpload(campaignId, file, setProgress);
      setResult(r);
      setReport(null);
      toast.success(`Updated ${r.updatedDays} days`);
    } catch (e) {
      const data = e.response?.data;
      if (data?.errors) setReport({ valid: false, errors: data.errors, warnings: data.warnings || [], summary: null });
      toast.error(errorMessage(e));
    } finally {
      setBusy(null); setProgress(null);
    }
  };

  if (!campaigns) return <p className="text-sm text-muted">Loading…</p>;
  if (campaigns.length === 0)
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight">Bulk Upload</h1>
        <div className="card mt-6 p-6 text-sm text-muted">Create a <Link className="text-accent hover:underline" to="/campaigns">campaign</Link> first, then upload its ZIP here.</div>
      </div>
    );

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Bulk Upload</h1>
        <select className="input w-auto max-w-xs" aria-label="Campaign" value={campaignId} onChange={(e) => { setParams({ campaign: e.target.value }); reset(); }} disabled={!!busy}>
          {campaigns.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </select>
      </header>

      <details className="card p-4 text-sm">
        <summary className="cursor-pointer font-medium">ZIP format</summary>
        <div className="mt-3 space-y-3 text-muted">
          <p>One folder per day plus a <code>manifest.json</code> that maps each day to its files. Put everything at the top of the ZIP or inside one folder. Every day of the campaign needs text, an image and a PDF.</p>
          <pre className="overflow-x-auto rounded-md bg-bg p-3 text-xs text-ink">{`30-Day-Campaign/
├── manifest.json
├── Day-01/  post.txt  image.jpg  solution.pdf
├── Day-02/  post.txt  image.jpg  solution.pdf
└── …`}</pre>
          <pre className="overflow-x-auto rounded-md bg-bg p-3 text-xs text-ink">{EXAMPLE}</pre>
          <p>Limits: text up to 3000 characters (UTF-8 .txt), images JPG or PNG up to 5 MB, PDFs up to 20 MB, ZIP up to 100 MB. Days already published are skipped and never overwritten.</p>
        </div>
      </details>

      <section className="card space-y-4 p-5">
        <div>
          <div className="text-sm text-muted">Uploading to</div>
          <div className="font-medium">{campaign?.name} <span className="font-normal text-muted">· {campaign?.durationDays} days</span></div>
        </div>

        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-line p-8 text-center hover:border-accent">
          <FileArchive className="h-6 w-6 text-muted" />
          <span className="text-sm">{file ? <><strong>{file.name}</strong> · {fmtSize(file.size)}</> : 'Choose a .zip file'}</span>
          <input ref={input} type="file" accept=".zip,application/zip" className="sr-only" onChange={chooseFile} disabled={!!busy} />
        </label>

        {progress !== null && (
          <div aria-live="polite">
            <progress max={100} value={progress} aria-label="Upload progress" className="h-2 w-full appearance-none overflow-hidden rounded-full [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-bg [&::-webkit-progress-value]:bg-accent" />
            <p className="mt-1 text-xs text-muted">{progress < 100 ? `Sending ${progress}%` : 'Processing and saving files… this can take a minute'}</p>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <button className="btn-ghost" onClick={check} disabled={!file || !!busy}>{busy === 'check' ? 'Checking…' : 'Check ZIP'}</button>
          <button className="btn-primary" onClick={upload} disabled={!file || !!busy || !report?.valid}>{busy === 'upload' ? 'Uploading…' : 'Upload'}</button>
        </div>
        {!report && !result && file && <p className="text-right text-xs text-muted">Check the ZIP first. Upload unlocks once it passes.</p>}
      </section>

      {report && (
        <section className="card p-5" aria-live="polite">
          {report.valid ? (
            <p className="flex items-center gap-2 font-medium text-ok"><CheckCircle2 className="h-5 w-5" /> Looks good: {report.summary.daysReady} days ready to upload.</p>
          ) : (
            <>
              <p className="flex items-center gap-2 font-medium text-bad"><XCircle className="h-5 w-5" /> {report.errors.length} problem{report.errors.length === 1 ? '' : 's'} found. Nothing has been uploaded.</p>
              <div className="mt-3 max-h-80 overflow-auto rounded-md border border-line">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-surface text-muted"><tr><th className="px-3 py-2 font-medium">Day</th><th className="px-3 py-2 font-medium">Field</th><th className="px-3 py-2 font-medium">Problem</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {report.errors.map((e, i) => (
                      <tr key={i}><td className="whitespace-nowrap px-3 py-2">{e.day ?? '—'}</td><td className="px-3 py-2">{FIELD[e.field] || e.field}</td><td className="px-3 py-2">{e.message}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {report.warnings?.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm text-warn">
              {report.warnings.map((w, i) => <li key={i} className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{w.message}</li>)}
            </ul>
          )}
        </section>
      )}

      {result && (
        <section className="card p-5" aria-live="polite">
          <p className="flex items-center gap-2 font-medium text-ok"><CheckCircle2 className="h-5 w-5" /> Updated {result.updatedDays} days.</p>
          {result.skipped?.length > 0 && <p className="mt-2 text-sm text-warn">Skipped: {result.skipped.map((s) => `day ${s.day} (${s.platform})`).join(', ')}, which were published while uploading.</p>}
          {result.warnings?.map((w, i) => <p key={i} className="mt-2 text-sm text-warn">{w.message}</p>)}
          <Link className="btn-primary mt-4" to={`/calendar?campaign=${campaignId}`}>Review in calendar</Link>
        </section>
      )}
    </div>
  );
}
