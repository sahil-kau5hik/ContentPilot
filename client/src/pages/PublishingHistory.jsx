import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, RotateCw } from 'lucide-react';
import * as publish from '../services/publishService.js';
import { listCampaigns } from '../services/campaignService.js';
import { errorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';
import StatusBadge from '../components/StatusBadge.jsx';

const fmt = (d) => new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export default function PublishingHistory() {
  const toast = useToast();
  const [campaigns, setCampaigns] = useState([]);
  const [filters, setFilters] = useState({ campaign: '', platform: '', status: '' });
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);

  useEffect(() => { listCampaigns().then(setCampaigns).catch(() => {}); }, []);
  useEffect(() => {
    const params = { page, limit: 25, ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) };
    publish.getHistory(params).then(setData).catch((e) => toast.error(errorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, page]);

  const set = (k) => (e) => { setPage(1); setFilters((f) => ({ ...f, [k]: e.target.value })); };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Publishing History</h1>

      <div className="flex flex-wrap gap-3">
        <select className="input w-auto" aria-label="Campaign" value={filters.campaign} onChange={set('campaign')}>
          <option value="">All campaigns</option>
          {campaigns.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </select>
        <select className="input w-auto" aria-label="Platform" value={filters.platform} onChange={set('platform')}>
          <option value="">Both platforms</option><option value="linkedin">LinkedIn</option><option value="github">GitHub</option>
        </select>
        <select className="input w-auto" aria-label="Status" value={filters.status} onChange={set('status')}>
          <option value="">Any status</option><option value="published">Published</option><option value="failed">Failed</option><option value="uncertain">Uncertain</option>
        </select>
      </div>

      {!data ? <p className="text-sm text-muted">Loading…</p> : data.items.length === 0 ? (
        <div className="card p-6 text-sm text-muted">No publishing attempts match.</div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="border-b border-line text-muted">
              <tr>{['When', 'Campaign', 'Day', 'Platform', 'Status', 'Retries', 'Result'].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.items.map((l) => (
                <tr key={l._id} className="align-top">
                  <td className="whitespace-nowrap px-4 py-3">{fmt(l.createdAt)}</td>
                  <td className="px-4 py-3">{l.campaignName}</td>
                  <td className="px-4 py-3">{l.dayNumber}</td>
                  <td className="px-4 py-3 capitalize">{l.platform}</td>
                  <td className="px-4 py-3"><StatusBadge status={l.status} /></td>
                  <td className="px-4 py-3">{l.retryCount}</td>
                  <td className="max-w-sm px-4 py-3">
                    {l.externalUrl && <a href={l.externalUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">Open <ExternalLink className="h-3.5 w-3.5" /></a>}
                    {l.error && <p className="text-bad">{l.error}</p>}
                    {l.status !== 'published' && l.contentId && (
                      <Link to={`/publish?content=${l.contentId}`} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
                        <RotateCw className="h-3 w-3" /> {l.status === 'uncertain' ? 'Confirm in Publish Center' : 'Retry in Publish Center'}
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.pages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted">Page {data.page} of {data.pages} · {data.total} attempts</span>
          <div className="flex gap-2">
            <button className="btn-ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
            <button className="btn-ghost" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
        </div>
      )}
    </div>
  );
}
