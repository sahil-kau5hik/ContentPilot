import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Pencil, Trash2, CalendarDays, GitBranch } from 'lucide-react';
import * as svc from '../services/campaignService.js';
import { errorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';
import Modal from '../components/Modal.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import CampaignForm from '../components/CampaignForm.jsx';
import { cadenceLabel, endDateFor, fmtDay, fmtTime } from '../utils.js';

export default function Campaigns() {
  const toast = useToast();
  const [campaigns, setCampaigns] = useState(null);
  const [dialog, setDialog] = useState(null); // {type:'create'} | {type:'edit',c} | {type:'delete',c}
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(
    () => svc.listCampaigns().then(setCampaigns).catch((e) => toast.error(errorMessage(e))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  useEffect(() => { load(); }, [load]);

  const save = async (payload) => {
    if (dialog.type === 'edit') {
      await svc.updateCampaign(dialog.c._id, payload);
      toast.success('Campaign updated');
    } else {
      const c = await svc.createCampaign(payload);
      toast.success(`Created ${c.durationDays} day slots`);
    }
    setDialog(null);
    load();
  };

  const remove = async () => {
    setDeleting(true);
    try {
      await svc.deleteCampaign(dialog.c._id);
      toast.success('Campaign deleted');
      setDialog(null);
      load();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Campaigns</h1>
        <button className="btn-primary" onClick={() => setDialog({ type: 'create' })}>
          <Plus className="h-4 w-4" /> New campaign
        </button>
      </header>

      {!campaigns ? (
        <p className="text-sm text-muted">Loading campaigns…</p>
      ) : campaigns.length === 0 ? (
        <div className="card p-8 text-center text-sm text-muted">No campaigns yet. Create one to get your day slots.</div>
      ) : (
        <ul className="space-y-3">
          {campaigns.map((c) => {
            const end = endDateFor(c.startDate, c.durationDays, c.skipDays || 0);
            return (
              <li key={c._id} className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-semibold">{c.name}</h2>
                    <p className="text-sm text-muted">
                      {fmtDay(c.startDate)} to {fmtDay(end)} · {c.durationDays} days · {cadenceLabel(c.skipDays || 0)}
                      {c.publishTime ? ` · ${fmtTime(c.publishTime)}` : ''}
                    </p>
                    {c.description && <p className="mt-1 text-sm">{c.description}</p>}
                    {c.github?.repo && (
                      <p className="mt-1 flex items-center gap-1 text-xs text-muted">
                        <GitBranch className="h-3.5 w-3.5" />
                        {c.github.repo}{c.github.branch && ` @ ${c.github.branch}`}{c.github.folder && ` / ${c.github.folder}`}
                      </p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Link className="btn-ghost" to={`/calendar?campaign=${c._id}`}><CalendarDays className="h-4 w-4" /> Calendar</Link>
                    <button className="btn-ghost px-2.5" aria-label={`Edit ${c.name}`} onClick={() => setDialog({ type: 'edit', c })}><Pencil className="h-4 w-4" /></button>
                    <button className="btn-ghost px-2.5 text-bad" aria-label={`Delete ${c.name}`} onClick={() => setDialog({ type: 'delete', c })}><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
                <div className="mt-3 flex gap-4 text-sm">
                  <span className="text-ok">{c.counts.published} published</span>
                  <span className="text-muted">{c.counts.pending} pending</span>
                  <span className={c.counts.failed ? 'text-bad' : 'text-muted'}>{c.counts.failed} failed</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {dialog && dialog.type !== 'delete' && (
        <Modal title={dialog.type === 'edit' ? 'Edit campaign' : 'New campaign'} onClose={() => setDialog(null)}>
          <CampaignForm campaign={dialog.c} onSubmit={save} onCancel={() => setDialog(null)} />
        </Modal>
      )}
      {dialog?.type === 'delete' && (
        <ConfirmDialog
          title="Delete campaign?"
          message={`"${dialog.c.name}" and all ${dialog.c.counts.total} of its day records and publishing history will be deleted. Posts already on LinkedIn or files already on GitHub are not touched.`}
          confirmLabel="Delete campaign"
          danger
          busy={deleting}
          onConfirm={remove}
          onCancel={() => setDialog(null)}
        />
      )}
    </div>
  );
}
