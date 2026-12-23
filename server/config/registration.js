// Who may create an account. Read lazily so it can be changed without code edits.
//   ALLOWED_EMAILS=a@x.com,b@y.com   only these addresses may register (recommended for a personal tool)
//   REGISTRATION_OPEN=true|false     explicit override when ALLOWED_EMAILS is not set
// With neither set, registration is open in development and CLOSED in production, so a freshly deployed
// instance cannot be signed up to by strangers.
export function registrationDecision(email) {
  const allowed = (process.env.ALLOWED_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (allowed.length) {
    return allowed.includes(email.toLowerCase())
      ? { ok: true }
      : { ok: false, message: 'Registration is restricted to approved email addresses.' };
  }
  const flag = process.env.REGISTRATION_OPEN;
  const open = flag === 'true' || (flag !== 'false' && process.env.NODE_ENV !== 'production');
  return open ? { ok: true } : { ok: false, message: 'Registration is closed on this server.' };
}
