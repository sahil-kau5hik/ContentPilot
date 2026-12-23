import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, GitBranch, Briefcase } from 'lucide-react';
import * as svc from '../services/integrationService.js';
import { errorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';

const PROVIDERS = {
  github: {
    name: 'GitHub',
    icon: GitBranch,
    blurb: "Uploads each day's PDF to the repository you choose on a campaign.",
    connectUrl: svc.githubConnectUrl,
    forget: 'ContentPilot will forget the connection and ask GitHub to revoke its access. Files already uploaded stay in your repositories. Days not yet uploaded cannot be sent until you reconnect.',
  },
  linkedin: {
    name: 'LinkedIn',
    icon: Briefcase,
    blurb: "Posts each day's text and image to your personal LinkedIn profile.",
    connectUrl: svc.linkedinConnectUrl,
    forget: 'ContentPilot will forget the connection and ask LinkedIn to revoke its access. Posts already on LinkedIn stay there. Days not yet posted cannot be sent until you reconnect.',
  },
};

const daysLeft = (iso) => Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);

function ProviderCard({ id, data, configured, busy, onConnect, onDisconnect }) {
  const { name, icon: Icon, blurb } = PROVIDERS[id];
  const left = data.expiresAt ? daysLeft(data.expiresAt) : null;
  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex gap-3">
          <Icon className="mt-1 h-5 w-5 text-muted" />
          <div>
            <h2 className="font-semibold">{name}</h2>
            <p className="text-sm text-muted">{blurb}</p>
            {data.status === 'connected' && (
              <p className="mt-2 flex items-center gap-1.5 text-sm text-ok"><CheckCircle2 className="h-4 w-4" /> Connected as <strong>{data.accountName}</strong></p>
            )}
            {data.status === 'connected' && left !== null && (
              <p className={`mt-1 text-sm ${left <= 7 ? 'text-warn' : 'text-muted'}`}>
                {left <= 7 && <AlertTriangle className="mr-1 inline h-4 w-4" />}
                Connection expires in {left} day{left === 1 ? '' : 's'}{left <= 7 ? '. Reconnect soon so scheduled days do not get stuck.' : '.'}
              </p>
            )}
            {data.status === 'needs_reconnect' && (
              <p className="mt-2 flex items-center gap-1.5 text-sm text-warn"><AlertTriangle className="h-4 w-4" /> The saved {name} connection no longer works (expired or revoked). Reconnect to keep publishing.</p>
            )}
            {data.status === 'not_connected' && <p className="mt-2 text-sm text-muted">Not connected.</p>}
            {!configured && <p className="mt-2 text-sm text-warn">The server has no {name} app configured yet (see the README).</p>}
          </div>
        </div>
        <div className="flex gap-2">
          {data.status !== 'not_connected' && <button className="btn-ghost" onClick={() => onDisconnect(id)} disabled={busy}>Disconnect</button>}
          <button className="btn-primary" onClick={() => onConnect(id)} disabled={busy || !configured}>
            {data.status === 'connected' ? 'Reconnect' : data.status === 'needs_reconnect' ? `Reconnect ${name}` : `Connect ${name}`}
          </button>
        </div>
      </div>
    </section>
  );
}

export default function Integrations() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null); // provider id
  const handledReturn = useRef(false);

  const load = () => svc.listIntegrations().then(setData).catch((e) => toast.error(errorMessage(e)));
  useEffect(() => {
    load();
    // Result of returning from a provider's authorization page (handled once, even if effects run twice).
    if (handledReturn.current) return;
    handledReturn.current = true;
    for (const [id, { name }] of Object.entries(PROVIDERS)) {
      const result = params.get(id);
      if (result === 'connected') toast.success(`${name} connected`);
      if (result === 'error') toast.error(params.get('reason') || `Could not connect ${name}`);
    }
    if ([...params.keys()].length) setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connect = async (id) => {
    setBusy(true);
    try {
      window.location.href = await PROVIDERS[id].connectUrl();
    } catch (e) {
      toast.error(errorMessage(e));
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await svc.disconnect(confirm);
      toast.success(`${PROVIDERS[confirm].name} disconnected`);
      setConfirm(null);
      load();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <p className="text-sm text-muted">Loading…</p>;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Integrations</h1>
      {Object.keys(PROVIDERS).map((id) => (
        <ProviderCard key={id} id={id} data={data.integrations.find((i) => i.provider === id)} configured={data.configured[id]} busy={busy} onConnect={connect} onDisconnect={setConfirm} />
      ))}
      {confirm && (
        <ConfirmDialog title={`Disconnect ${PROVIDERS[confirm].name}?`} message={PROVIDERS[confirm].forget} confirmLabel="Disconnect" danger busy={busy} onConfirm={remove} onCancel={() => setConfirm(null)} />
      )}
    </div>
  );
}
