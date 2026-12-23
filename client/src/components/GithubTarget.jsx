import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import * as svc from '../services/integrationService.js';
import { errorMessage } from '../services/api.js';

// Repo + branch + folder. Uses dropdowns from the connected GitHub account, or plain inputs when not connected.
export default function GithubTarget({ value, onChange }) {
  const [repos, setRepos] = useState(null); // null = loading, false = not usable
  const [branches, setBranches] = useState([]);
  const [note, setNote] = useState('');

  useEffect(() => {
    svc.listIntegrations()
      .then(async (r) => {
        const gh = r.integrations.find((i) => i.provider === 'github');
        if (gh?.status !== 'connected') {
          setNote(gh?.status === 'needs_reconnect' ? 'GitHub needs to be reconnected to load your repositories.' : 'Connect GitHub to pick from your repositories.');
          return setRepos(false);
        }
        setRepos(await svc.githubRepos());
      })
      .catch((e) => { setNote(errorMessage(e)); setRepos(false); });
  }, []);

  useEffect(() => {
    if (!repos || !value.repo) return setBranches([]);
    svc.githubBranches(value.repo).then(setBranches).catch(() => setBranches([]));
  }, [repos, value.repo]);

  const set = (patch) => onChange({ ...value, ...patch });
  const withCurrent = (list, current) => (current && !list.includes(current) ? [current, ...list] : list);

  if (repos === null) return <p className="text-sm text-muted">Loading GitHub…</p>;

  return (
    <div className="space-y-3">
      {repos ? (
        <>
          <div>
            <label className="label" htmlFor="c-repo">Repository</label>
            <select id="c-repo" className="input" value={value.repo} onChange={(e) => {
              const r = repos.find((x) => x.fullName === e.target.value);
              set({ repo: e.target.value, branch: r?.defaultBranch || '' });
            }}>
              <option value="">Select a repository…</option>
              {withCurrent(repos.map((r) => r.fullName), value.repo).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="c-branch">Branch</label>
              <select id="c-branch" className="input" value={value.branch} onChange={(e) => set({ branch: e.target.value })} disabled={!value.repo}>
                <option value="">Select a branch…</option>
                {withCurrent(branches, value.branch).map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="c-folder">Folder</label>
              <input id="c-folder" className="input" placeholder="GFG-POTD" value={value.folder} onChange={(e) => set({ folder: e.target.value })} />
            </div>
          </div>
        </>
      ) : (
        <>
          <div>
            <label className="label" htmlFor="c-repo">Repository</label>
            <input id="c-repo" className="input" placeholder="owner/repository" value={value.repo} onChange={(e) => set({ repo: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="c-branch">Branch</label>
              <input id="c-branch" className="input" placeholder="main" value={value.branch} onChange={(e) => set({ branch: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="c-folder">Folder</label>
              <input id="c-folder" className="input" placeholder="GFG-POTD" value={value.folder} onChange={(e) => set({ folder: e.target.value })} />
            </div>
          </div>
          <p className="text-xs text-muted">{note} <Link to="/integrations" className="text-accent hover:underline">Open Integrations</Link></p>
        </>
      )}
      <p className="text-xs text-muted">Each PDF is saved as <code>{value.folder ? `${value.folder.replace(/^\/+|\/+$/g, '')}/` : ''}Day-01/&lt;file&gt;.pdf</code>.</p>
    </div>
  );
}
