const styles = {
  pending: 'text-muted border-line',
  publishing: 'text-accent border-accent/40',
  published: 'text-ok border-ok/40',
  failed: 'text-bad border-bad/40',
  partial: 'text-warn border-warn/40',
  uncertain: 'text-warn border-warn/40',
};

export default function StatusBadge({ status, title }) {
  return (
    <span title={title || undefined} className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium capitalize ${styles[status] || styles.pending}`}>
      {status}
    </span>
  );
}
