import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getToday } from '../services/dashboardService.js';
import { getOverdue } from '../services/publishService.js';
import { errorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';
import PublishCard from '../components/PublishCard.jsx';
import { fmtDay, pad } from '../utils.js';

export default function PublishCenter() {
  const toast = useToast();
  const [params] = useSearchParams();
  const selected = params.get('content');
  const [today, setToday] = useState(null);
  const [overdue, setOverdue] = useState([]);

  const load = useCallback(async () => {
    try {
      const [t, o] = await Promise.all([getToday(), getOverdue()]);
      setToday(t);
      setOverdue(o);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  if (!today) return <p className="text-sm text-muted">Loading…</p>;

  const todayIds = new Set(today.map((t) => t._id));
  const cards = selected ? [{ _id: selected }] : today;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Publish Center</h1>
        <p className="text-sm text-muted">Nothing is ever published until you press the button and confirm.</p>
      </header>

      {selected && <Link to="/publish" className="text-sm text-accent hover:underline">← Back to today</Link>}

      {cards.length === 0 ? (
        <div className="card p-6 text-sm text-muted">Nothing is scheduled for today. Check the <Link className="text-accent hover:underline" to="/calendar">calendar</Link>{overdue.length ? ' or catch up on an earlier day below.' : '.'}</div>
      ) : (
        cards.map((c) => <PublishCard key={c._id} id={c._id} isToday={todayIds.has(c._id)} onChanged={load} />)
      )}

      {!selected && overdue.length > 0 && (
        <section className="card">
          <h2 className="border-b border-line px-4 py-3 font-medium">Earlier days not fully published</h2>
          <ul className="divide-y divide-line">
            {overdue.map((o) => (
              <li key={o._id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                <span>{o.campaignId?.name} · Day {pad(o.dayNumber)} <span className="text-muted">· {fmtDay(o.scheduledDate)}</span></span>
                <Link className="btn-ghost py-1.5" to={`/publish?content=${o._id}`}>Open</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
