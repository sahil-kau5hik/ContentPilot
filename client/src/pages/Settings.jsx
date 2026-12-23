import { useAuth } from '../context/AuthContext.jsx';
import { useTheme } from '../hooks/useTheme.js';

export default function Settings() {
  const { user } = useAuth();
  const { dark, toggle } = useTheme();
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <section className="card divide-y divide-line">
        <div className="p-4">
          <div className="text-sm text-muted">Name</div>
          <div>{user.name}</div>
        </div>
        <div className="p-4">
          <div className="text-sm text-muted">Email</div>
          <div>{user.email}</div>
        </div>
        <div className="flex items-center justify-between p-4">
          <div>
            <div>Dark mode</div>
            <div className="text-sm text-muted">Saved in this browser.</div>
          </div>
          <button className="btn-ghost" onClick={toggle} aria-pressed={dark}>{dark ? 'On' : 'Off'}</button>
        </div>
      </section>
    </div>
  );
}
