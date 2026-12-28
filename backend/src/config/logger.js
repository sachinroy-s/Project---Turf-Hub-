import pino from 'pino';

export function createLogger(level = 'info') {
  return pino({
    level,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        'password',
        'passwordHash',
        'token',
        'refreshToken',
      ],
      remove: true,
    },
    base: { service: 'arena-reserve-api' },
  });
}

export const logger = createLogger(
  process.env.NODE_ENV === 'test' ? 'silent' : process.env.LOG_LEVEL || 'info',
);
