import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import Modal from './Modal.jsx';
import { updateContent } from '../services/campaignService.js';
import { errorMessage } from '../services/api.js';

const LOCKED = ['publishing', 'published', 'uncertain'];
const MAX = 3000;
const MB = 1024 * 1024;

export default function EditContentModal({ item, onSaved, onClose }) {
  const [text, setText] = useState(item.linkedin.text);
  const [image, setImage] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [pdf, setPdf] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const liLocked = LOCKED.includes(item.linkedin.status);
  const ghLocked = LOCKED.includes(item.github.status);

  useEffect(() => {
    if (!image) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(image);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  const pick = (setter, limit, label) => (e) => {
    const f = e.target.files[0];
    if (f && f.size > limit) {
      setError(`${label} must be under ${limit / MB} MB`);
      e.target.value = '';
      return;
    }
    setError('');
    setter(f || null);
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const payload = {};
      if (!liLocked && text !== item.linkedin.text) payload.text = text;
      if (image) payload.image = image;
      if (pdf) payload.pdf = pdf;
      if (Object.keys(payload).length === 0) return onClose();
      onSaved(await updateContent(item._id, payload));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal title={`Edit Day ${String(item.dayNumber).padStart(2, '0')}`} onClose={onClose} wide>
      <label className="label" htmlFor="li-text">LinkedIn post text</label>
      <textarea id="li-text" className="input font-[inherit]" rows={8} value={text} onChange={(e) => setText(e.target.value)} disabled={liLocked} maxLength={MAX} />
      <div className="mt-1 flex justify-between text-xs text-muted">
        <span>{liLocked ? `Locked: this post is ${item.linkedin.status}.` : ''}</span>
        <span className={text.length > MAX - 100 ? 'text-warn' : ''}>{text.length}/{MAX}</span>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="li-image">Image (JPG or PNG, up to 5 MB)</label>
          {(previewUrl || item.linkedin.imageUrl) && <img src={previewUrl || item.linkedin.imageUrl} alt="Post preview" className="mb-2 h-28 w-full rounded-md border border-line object-cover" />}
          <input id="li-image" type="file" accept=".jpg,.jpeg,.png,image/jpeg,image/png" className="text-sm" disabled={liLocked} onChange={pick(setImage, 5 * MB, 'Image')} />
        </div>
        <div>
          <label className="label" htmlFor="gh-pdf">PDF (up to 20 MB)</label>
          <p className="mb-2 flex items-center gap-1.5 text-sm"><FileText className="h-4 w-4 text-muted" />{pdf?.name || item.github.pdfName || <span className="text-muted">No PDF yet</span>}</p>
          <input id="gh-pdf" type="file" accept=".pdf,application/pdf" className="text-sm" disabled={ghLocked} onChange={pick(setPdf, 20 * MB, 'PDF')} />
          {ghLocked && <p className="mt-1 text-xs text-muted">Locked: this file is {item.github.status}.</p>}
        </div>
      </div>

      {error && <p className="mt-3 text-sm text-bad" role="alert">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={busy || (liLocked && ghLocked)}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </Modal>
  );
}
