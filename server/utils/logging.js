import morgan from 'morgan';

// Request log line WITHOUT the query string. OAuth callbacks carry a one-time code and a signed state in the query,
// and hosting platforms keep logs for a long time, so queries are never logged.
morgan.token('safe-path', (req) => (req.originalUrl || req.url || '').split('?')[0]);

export const LOG_FORMAT = ':method :safe-path :status :res[content-length] - :response-time ms';

export const createRequestLogger = (stream = process.stdout) => morgan(LOG_FORMAT, { stream });
