export function createRequestLogger(logger) {
  return (req, res, next) => {
    const startNs = process.hrtime.bigint();

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      const logPayload = {
        requestId: req.id,
        method: req.method,
        path: req.originalUrl.split('?')[0],
        statusCode: res.statusCode,
        durationMs: Number(durationMs.toFixed(2)),
      };

      if (res.statusCode >= 500) {
        logger.error(logPayload, 'HTTP request failed');
      } else if (res.statusCode >= 400) {
        logger.warn(logPayload, 'HTTP request warning');
      } else {
        logger.info(logPayload, 'HTTP request completed');
      }
    });

    next();
  };
}
