import { ImageOff } from 'lucide-react';
import Modal from './Modal.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { fmtDay, pad } from '../utils.js';

// Final look before anything is sent to a public profile.
export default function LinkedinPostDialog({ item, busy, onConfirm, onCancel }) {
  const { user } = useAuth();
  const { linkedin } = item;
  const retry = linkedin.status === 'failed';
  return (
    <Modal title={`Post Day ${pad(item.dayNumber)} to LinkedIn?`} onClose={busy ? () => {} : onCancel} wide>
      <p className="mb-3 text-sm text-muted">This publishes publicly on your personal profile. It cannot be undone from ContentPilot, so check it first.{retry && ' The previous attempt failed before anything was posted, so retrying is safe.'}</p>
      <div className="rounded-lg border border-line">
        <div className="flex items-center gap-3 p-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-accent/15 text-sm font-semibold text-accent">{user.name[0]?.toUpperCase()}</div>
          <div>
            <div className="text-sm font-semibold">{user.name}</div>
            <div className="text-xs text-muted">Scheduled for {fmtDay(item.scheduledDate)}</div>
          </div>
        </div>
        <p className="max-h-48 overflow-auto whitespace-pre-wrap px-4 pb-4 text-sm">{linkedin.text}</p>
        {linkedin.imageUrl ? <img src={linkedin.imageUrl} alt="Post attachment" className="max-h-56 w-full border-t border-line object-cover" /> : <div className="flex h-24 items-center justify-center gap-2 border-t border-line text-sm text-muted"><ImageOff className="h-4 w-4" /> No image</div>}
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn-primary" onClick={onConfirm} disabled={busy}>{busy ? 'Posting…' : retry ? 'Retry post' : 'Post to LinkedIn'}</button>
      </div>
    </Modal>
  );
}
