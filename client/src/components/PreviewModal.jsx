import { FileText, ImageOff } from 'lucide-react';
import Modal from './Modal.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { fmtDay, pad } from '../utils.js';

export default function PreviewModal({ item, onClose }) {
  const { user } = useAuth();
  const { linkedin, github } = item;
  const missing = [!linkedin.text && 'LinkedIn text', !linkedin.imageUrl && 'image', !github.pdfUrl && 'PDF'].filter(Boolean);

  return (
    <Modal title={`Preview · Day ${pad(item.dayNumber)} · ${fmtDay(item.scheduledDate)}`} onClose={onClose} wide>
      {missing.length > 0 && (
        <p className="mb-4 rounded-md border border-warn/40 px-3 py-2 text-sm text-warn">Missing: {missing.join(', ')}. This day cannot be published until they are added.</p>
      )}
      <div className="rounded-lg border border-line">
        <div className="flex items-center gap-3 p-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-accent/15 font-semibold text-accent">{user.name[0]?.toUpperCase()}</div>
          <div>
            <div className="text-sm font-semibold">{user.name}</div>
            <div className="text-xs text-muted">Scheduled for {fmtDay(item.scheduledDate)}</div>
          </div>
        </div>
        <p className="whitespace-pre-wrap px-4 pb-4 text-sm">{linkedin.text || <span className="text-muted">No text yet.</span>}</p>
        {linkedin.imageUrl ? (
          <img src={linkedin.imageUrl} alt="Post attachment" className="w-full border-t border-line" />
        ) : (
          <div className="flex h-40 items-center justify-center gap-2 border-t border-line text-sm text-muted"><ImageOff className="h-4 w-4" /> No image yet</div>
        )}
      </div>
      <div className="mt-4 flex items-center gap-2 text-sm">
        <FileText className="h-4 w-4 text-muted" />
        <span className="text-muted">GitHub PDF:</span>
        <span>{github.pdfName || 'none'}</span>
      </div>
    </Modal>
  );
}
