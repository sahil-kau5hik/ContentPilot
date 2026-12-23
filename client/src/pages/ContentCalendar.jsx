import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Eye, Pencil, Send, Share2, UploadCloud } from 'lucide-react';
import * as svc from '../services/campaignService.js';
import { errorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import EditContentModal from '../components/EditContentModal.jsx';
import PreviewModal from '../components/PreviewModal.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import LinkedinPostDialog from '../components/LinkedinPostDialog.jsx';
import LinkedinResolveDialog from '../components/LinkedinResolveDialog.jsx';
import { cadenceLabel, fmtDay, fmtTime, localToday, pad } from '../utils.js';

export default function ContentCalendar() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [campaigns, setCampaigns] = useState(null);
  const [items, setItems] = useState(null);
  const [dialog, setDialog] = useState(null); // {type:'edit'|'preview', item}
  const [uploading, setUploading] = useState(false);
  const today = localToday();

  useEffect(() => {
    svc.listCampaigns().then(setCampaigns).catch((e) => toast.error(errorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = params.get('campaign') || campaigns?.[0]?._id;

  useEffect(() => {
    if (!selected) return;
    setItems(null);
    svc.listContent(selected).then(setItems).catch((e) => toast.error(errorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  if (!campaigns) return <p className="text-sm text-muted">Loading…</p>;
  if (campaigns.length === 0)
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight">Content Calendar</h1>
        <div className="card mt-6 p-6 text-sm text-muted">
          You have no campaigns yet. <Link className="text-accent hover:underline" to="/campaigns">Create one</Link> to see its days here.
        </div>
      </div>
    );

  const campaign = campaigns.find((c) => c._id === selected);
  const target = (i) => {
    const g = campaign?.github || {};
    const folder = g.folder ? `${g.folder}/` : '';
    return { repo: g.repo, branch: g.branch, path: `${folder}Day-${pad(i.dayNumber)}/${i.github.pdfName}` };
  };

  // Runs a LinkedIn action and updates the row. A result of failed/uncertain is reported, not thrown.
  const runLinkedin = async (action, { keepOpenOnUncertain = false } = {}) => {
    setUploading(true);
    try {
      const { item, result } = await action();
      setItems((list) => list.map((x) => (x._id === item._id ? item : x)));
      (result.status === 'published' ? toast.success : toast.error)(result.message);
      setDialog(result.status === 'uncertain' && !keepOpenOnUncertain ? { type: 'li-resolve', item } : null);
    } catch (e) {
      toast.error(errorMessage(e));
      setDialog(null);
    } finally {
      setUploading(false);
    }
  };

  const uploadToGithub = async () => {
    const id = dialog.item._id;
    setUploading(true);
    try {
      const { item, result } = await svc.uploadPdfToGithub(id);
      setItems((list) => list.map((x) => (x._id === item._id ? item : x)));
      (result.status === 'published' ? toast.success : toast.error)(result.message);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setUploading(false);
      setDialog(null);
    }
  };

  const replace = (updated) => {
    setItems((list) => list.map((i) => (i._id === updated._id ? updated : i)));
    setDialog(null);
    toast.success('Saved');
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Content Calendar</h1>
          {campaign && (
            <p className="text-sm text-muted">
              {cadenceLabel(campaign.skipDays || 0)}
              {campaign.publishTime ? ` · Target ${fmtTime(campaign.publishTime)}` : ''}
            </p>
          )}
        </div>
        <select className="input w-auto max-w-xs" aria-label="Campaign" value={selected} onChange={(e) => setParams({ campaign: e.target.value })}>
          {campaigns.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </select>
      </header>

      {!items ? (
        <p className="text-sm text-muted">Loading days…</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="border-b border-line text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Day</th>
                <th className="px-4 py-2 font-medium">Date</th>
                <th className="px-4 py-2 font-medium">LinkedIn text</th>
                <th className="px-4 py-2 font-medium">Image</th>
                <th className="px-4 py-2 font-medium">PDF</th>
                <th className="px-4 py-2 font-medium">LinkedIn</th>
                <th className="px-4 py-2 font-medium">GitHub</th>
                <th className="px-4 py-2 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((i) => {
                const isToday = i.scheduledDate.slice(0, 10) === today;
                return (
                  <tr key={i._id} className={isToday ? 'bg-accent/5' : ''}>
                    <td className="whitespace-nowrap px-4 py-3 font-medium">Day {pad(i.dayNumber)}</td>
                    <td className="whitespace-nowrap px-4 py-3">{fmtDay(i.scheduledDate)}{isToday && <span className="ml-2 text-xs font-medium text-accent">Today</span>}</td>
                    <td className="max-w-[16rem] px-4 py-3"><span className="line-clamp-2">{i.linkedin.text || <span className="text-muted">Empty</span>}</span></td>
                    <td className="px-4 py-3">{i.linkedin.imageUrl ? <img src={i.linkedin.imageUrl} alt="" className="h-10 w-10 rounded object-cover" /> : <span className="text-muted">None</span>}</td>
                    <td className="max-w-[10rem] truncate px-4 py-3">{i.github.pdfUrl ? <a href={i.github.pdfUrl} target="_blank" rel="noreferrer" className="text-accent hover:underline">{i.github.pdfName}</a> : <span className="text-muted">None</span>}</td>
                    <td className="px-4 py-3"><StatusBadge status={i.linkedin.status} title={i.linkedin.error} /></td>
                    <td className="px-4 py-3"><StatusBadge status={i.github.status} title={i.github.error} /></td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="flex justify-end gap-1.5">
                        <button className="btn-ghost px-2.5 py-1.5" aria-label={`Preview day ${i.dayNumber}`} onClick={() => setDialog({ type: 'preview', item: i })}><Eye className="h-4 w-4" /></button>
                        <button className="btn-ghost px-2.5 py-1.5" aria-label={`Edit day ${i.dayNumber}`} onClick={() => setDialog({ type: 'edit', item: i })}><Pencil className="h-4 w-4" /></button>
                        <button className="btn-ghost px-2.5 py-1.5" aria-label={`Post day ${i.dayNumber} to LinkedIn`} title={i.linkedin.status === 'uncertain' ? 'Result unknown: confirm whether it is on LinkedIn' : 'Post this day to LinkedIn'} disabled={!i.linkedin.text || !i.linkedin.imageUrl || ['published', 'publishing'].includes(i.linkedin.status)} onClick={() => setDialog({ type: i.linkedin.status === 'uncertain' ? 'li-resolve' : 'li-post', item: i })}><Share2 className="h-4 w-4" /></button>
                        <button className="btn-ghost px-2.5 py-1.5" aria-label={`Upload day ${i.dayNumber} PDF to GitHub`} title="Upload this day's PDF to GitHub" disabled={!i.github.pdfUrl || ['published', 'publishing'].includes(i.github.status)} onClick={() => setDialog({ type: 'github', item: i })}><UploadCloud className="h-4 w-4" /></button>
                        <Link className="btn-ghost px-2.5 py-1.5" to={`/publish?content=${i._id}`} aria-label={`Open day ${i.dayNumber} in Publish Center`} title="Publish this day (opens the Publish Center)"><Send className="h-4 w-4" /></Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {dialog?.type === 'edit' && <EditContentModal item={dialog.item} onSaved={replace} onClose={() => setDialog(null)} />}
      {dialog?.type === 'github' && (() => {
        const t = target(dialog.item);
        const ready = t.repo && t.branch;
        return (
          <ConfirmDialog
            title={`Upload Day ${pad(dialog.item.dayNumber)} PDF to GitHub?`}
            message={ready ? `${dialog.item.github.pdfName} will be committed to ${t.repo} (${t.branch}) at ${t.path}.${dialog.item.github.status === 'uncertain' ? ' A previous attempt had an unknown result; GitHub is checked first, so this will not create a duplicate.' : ''}` : 'Choose a GitHub repository and branch on this campaign first.'}
            confirmLabel={dialog.item.github.status === 'pending' ? 'Upload' : 'Retry upload'}
            busy={uploading}
            onConfirm={ready ? uploadToGithub : () => setDialog(null)}
            onCancel={() => setDialog(null)}
          />
        );
      })()}
      {dialog?.type === 'li-post' && (
        <LinkedinPostDialog item={dialog.item} busy={uploading} onCancel={() => setDialog(null)} onConfirm={() => runLinkedin(() => svc.postToLinkedin(dialog.item._id))} />
      )}
      {dialog?.type === 'li-resolve' && (
        <LinkedinResolveDialog item={dialog.item} busy={uploading} onCancel={() => setDialog(null)} onResolve={(body) => runLinkedin(() => svc.resolveLinkedin(dialog.item._id, body), { keepOpenOnUncertain: true })} />
      )}
      {dialog?.type === 'preview' && <PreviewModal item={dialog.item} onClose={() => setDialog(null)} />}
    </div>
  );
}
