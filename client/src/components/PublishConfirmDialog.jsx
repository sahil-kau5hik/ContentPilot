import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import Modal from './Modal.jsx';
import { fmtDay, pad } from '../utils.js';

const PLAN = {
  publish: { tone: 'text-ink', label: 'Will be sent' },
  retry: { tone: 'text-ink', label: 'Will be sent again' },
  done: { tone: 'text-muted', label: 'Already published, skipped' },
  confirm: { tone: 'text-warn', label: 'Not sent: waiting for you to confirm the earlier result' },
  wait: { tone: 'text-warn', label: 'Not sent: an attempt is in progress' },
  blocked: { tone: 'text-bad', label: 'Cannot run' },
};

// Last look before anything goes out. The key is created when the dialog opens, so a repeated click or a
// retried request from this dialog can never publish twice.
export default function PublishConfirmDialog({ status, isToday, busy, onConfirm, onCancel }) {
  const [key] = useState(() => crypto.randomUUID());
  const { item, campaign, readiness } = status;
  const rows = [
    { name: 'LinkedIn', r: readiness.linkedin, detail: item.linkedin.text.slice(0, 160) + (item.linkedin.text.length > 160 ? '…' : '') },
    { name: 'GitHub', r: readiness.github, detail: `${item.github.pdfName || 'PDF'} → ${campaign.github.repo || '(no repository)'} @ ${campaign.github.branch || '?'}` },
  ];
  const runnable = rows.filter((x) => ['publish', 'retry'].includes(x.r.action)).length;

  return (
    <Modal title={`Publish Day ${pad(item.dayNumber)}?`} onClose={busy ? () => {} : onCancel} wide>
      {!isToday && (
        <p className="mb-3 flex gap-2 rounded-md border border-warn/40 p-3 text-sm text-warn">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> This day is scheduled for {fmtDay(item.scheduledDate)}, not today.
        </p>
      )}
      <p className="mb-3 text-sm text-muted">LinkedIn posts are public and cannot be undone from ContentPilot. Each platform is handled on its own: if one fails, the other is not affected.</p>
      <ul className="divide-y divide-line rounded-md border border-line">
        {rows.map(({ name, r, detail }) => (
          <li key={name} className="p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-medium">{name}</span>
              <span className={`text-xs ${PLAN[r.action].tone}`}>{PLAN[r.action].label}</span>
            </div>
            {['publish', 'retry'].includes(r.action) && <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{detail}</p>}
            {r.action === 'blocked' && <p className="mt-1 text-sm text-bad">{r.message}</p>}
          </li>
        ))}
      </ul>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn-primary" onClick={() => onConfirm(key)} disabled={busy || runnable === 0}>{busy ? 'Publishing…' : 'Publish now'}</button>
      </div>
    </Modal>
  );
}
