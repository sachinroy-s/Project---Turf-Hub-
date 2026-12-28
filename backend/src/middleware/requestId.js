import crypto from 'node:crypto';

export function requestIdMiddleware(req, res, next) {
  const incoming = req.get('X-Request-Id');
  const requestId =
    incoming && /^[a-zA-Z0-9._-]{1,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  req.id = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}
