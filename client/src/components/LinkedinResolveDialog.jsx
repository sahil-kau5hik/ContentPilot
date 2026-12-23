import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import Modal from './Modal.jsx';
import { pad } from '../utils.js';

// Shown when a post's outcome is unknown. ContentPilot cannot look it up, so the member tells it.
export default function LinkedinResolveDialog({ item, busy, onResolve, onCancel }) {
  const [url, setUrl] = useState('');
  return (
    <Modal title={`Day ${pad(item.dayNumber)}: is the post on LinkedIn?`} onClose={busy ? () => {} : onCancel}>
      <p className="flex gap-2 text-sm text-warn"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> The result of the last attempt is unknown. To avoid a duplicate, ContentPilot will not retry on its own.</p>
      <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted">
        <li>Open your LinkedIn profile and look under <strong>Posts</strong> (or Activity).</li>
        <li>Tell ContentPilot what you found.</li>
      </ol>
      {item.linkedin.error && <p className="mt-3 rounded-md bg-bg p-3 text-xs text-muted">{item.linkedin.error}</p>}
      <div className="mt-4">
        <label className="label" htmlFor="li-url">Link to the post (optional, only if it is there)</label>
        <input id="li-url" className="input" placeholder="https://www.linkedin.com/feed/update/…" value={url} onChange={(e) => setUrl(e.target.value)} />
      </div>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button className="btn-ghost" onClick={onCancel} disabled={busy}>Decide later</button>
        <button className="btn-ghost" onClick={() => onResolve({ outcome: 'not_posted' })} disabled={busy}>It is not there</button>
        <button className="btn-primary" onClick={() => onResolve({ outcome: 'posted', ...(url.trim() ? { postUrl: url.trim() } : {}) })} disabled={busy}>It is posted</button>
      </div>
    </Modal>
  );
}
