import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getStats, getToday, getActivity } from '../services/dashboardService.js';
import { errorMessage } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { fmtTime } from '../utils.js';

const fmt = (d) => new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function Stat({ label, value, tone = '' }) {
  return (
    <div className="card p-4">
      <div className="text-sm text-muted">{label}</div>
      <div className={`mt-1 text-3xl font-semibold tabular-nums ${tone}`}>{value}</div>
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);

  useEffect(() => {
    Promise.all([getStats(), getToday(), getActivity()])
      .then(([stats, today, activity]) => setData({ stats, today, activity }))
      .catch((err) => toast.error(errorMessage(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!data) return <p className="text-sm text-muted">Loading dashboard…</p>;
  const { stats, today, activity } = data;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Hi, {user.name.split(' ')[0]}</h1>
        <p className="text-sm text-muted">{new Date().toLocaleDateString(undefined, { dateStyle: 'full' })}</p>
      </header>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Campaign totals">
        <Stat label="Campaign days" value={stats.total} />
        <Stat label="Published" value={stats.published} tone="text-ok" />
        <Stat label="Pending" value={stats.pending} />
        <Stat label="Failed" value={stats.failed} tone={stats.failed ? 'text-bad' : ''} />
      </section>

      <section className="card">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="font-medium">Today's content</h2>
          {today.length > 0 && <Link className="btn-primary py-1.5" to="/publish">Open Publish Center</Link>}
        </div>
        {today.length === 0 ? (
          <p className="p-4 text-sm text-muted">Nothing is scheduled for today.</p>
        ) : (
          <ul className="divide-y divide-line">
            {today.map((c) => (
              <li key={c._id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <div className="font-medium">
                    {c.campaignId?.name} · Day {String(c.dayNumber).padStart(2, '0')}
                    {c.campaignId?.publishTime && <span className="ml-2 text-xs font-normal text-muted">· Target {fmtTime(c.campaignId.publishTime)}</span>}
                  </div>
                  <div className="line-clamp-1 max-w-xl text-sm text-muted">{c.linkedin?.text || 'No LinkedIn text yet'}</div>
                </div>
                <div className="flex items-center gap-2 text-xs text-muted">
                  LinkedIn <StatusBadge status={c.linkedin?.status} />
                  GitHub <StatusBadge status={c.github?.status} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2 className="border-b border-line px-4 py-3 font-medium">Recent publishing activity</h2>
        {activity.length === 0 ? (
          <p className="p-4 text-sm text-muted">No publishing activity yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-muted">
                <tr>
                  <th className="px-4 py-2 font-medium">When</th>
                  <th className="px-4 py-2 font-medium">Campaign</th>
                  <th className="px-4 py-2 font-medium">Day</th>
                  <th className="px-4 py-2 font-medium">Platform</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {activity.map((a) => (
                  <tr key={a._id}>
                    <td className="whitespace-nowrap px-4 py-2">{fmt(a.createdAt)}</td>
                    <td className="px-4 py-2">{a.campaignName}</td>
                    <td className="px-4 py-2">{a.dayNumber}</td>
                    <td className="px-4 py-2 capitalize">{a.platform}</td>
                    <td className="px-4 py-2"><StatusBadge status={a.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
