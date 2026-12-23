import { Check, X } from 'lucide-react';

export default function ChecksList({ checks }) {
  return (
    <ul className="space-y-1 text-sm">
      {checks.map((c) => (
        <li key={c.label} className="flex items-start gap-2">
          {c.ok ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-ok" /> : <X className="mt-0.5 h-4 w-4 shrink-0 text-bad" />}
          <span className={c.ok ? '' : 'text-bad'}>
            {c.label}
            {(c.detail && (!c.ok || c.label.includes('connected'))) && <span className="text-muted"> · {c.detail}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
