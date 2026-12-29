import 'dotenv/config';
import { loadEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { initAllModelIndexes } from './modules/index.js';
import { createApp } from './app.js';
import { runExpirePendingBookingsJob } from './jobs/expirePendingBookings.job.js';
import { runCompletePastBookingsJob } from './jobs/completePastBookings.job.js';
import { runPaymentReconciliationJob } from './jobs/paymentReconciliation.job.js';
import { createRazorpayAdapter } from './config/razorpay.js';

export function startBackgroundJobs({
  logger,
  razorpay,
  expireIntervalMs = 60_000,
  completeIntervalMs = 5 * 60_000,
  reconcileIntervalMs = 5 * 60_000,
  expireJob = runExpirePendingBookingsJob,
  completeJob = runCompletePastBookingsJob,
  reconcileJob = () => runPaymentReconciliationJob({ razorpay }),
} = {}) {
  const runSafely = (name, fn) => async () => {
    try {
      const outcome = await fn();
      if (outcome?.ran) {
        logger.debug({ job: name, result: outcome.result }, 'Background job completed');
      }
    } catch (err) {
      logger.error({ job: name, err: err?.message }, 'Background job failed');
    }
  };

  const expireTimer = setInterval(runSafely('expirePendingBookings', expireJob), expireIntervalMs);
  const completeTimer = setInterval(
    runSafely('completePastBookings', completeJob),
    completeIntervalMs,
  );
  const reconcileTimer = setInterval(
    runSafely('paymentReconciliation', reconcileJob),
    reconcileIntervalMs,
  );
  expireTimer.unref?.();
  completeTimer.unref?.();
  reconcileTimer.unref?.();

  logger.info(
    { expireIntervalMs, completeIntervalMs, reconcileIntervalMs },
    'Background jobs scheduled',
  );

  return {
    stop() {
      clearInterval(expireTimer);
      clearInterval(completeTimer);
      clearInterval(reconcileTimer);
      logger.info('Background jobs stopped');
    },
  };
}

export function createGracefulShutdown({ server, logger, timeoutMs = 10000, stopJobs, onComplete }) {
  let shuttingDown = false;

  return async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;

    logger.info({ signal }, 'Graceful shutdown initiated');

    const forceTimer = setTimeout(() => {
      logger.error({ timeoutMs }, 'Graceful shutdown timed out; forcing exit');
      if (onComplete) onComplete(1);
    }, timeoutMs);
    forceTimer.unref?.();

    try {
      if (typeof stopJobs === 'function') {
        stopJobs();
      }
      if (server) {
        await new Promise((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        });
        logger.info('HTTP server closed');
      }
      await disconnectDatabase({ logger });
      clearTimeout(forceTimer);
      if (onComplete) onComplete(0);
    } catch (err) {
      clearTimeout(forceTimer);
      logger.error({ err: err.message }, 'Error during graceful shutdown');
      if (onComplete) onComplete(1);
    }
  };
}

async function bootstrap() {
  const config = loadEnv(process.env);
  const logger = createLogger(config.logLevel);

  await connectDatabase(config.mongodbUri, { logger });
  await initAllModelIndexes();

  const app = createApp(config, { logger });
  const server = app.listen(config.port, () => {
    logger.info(
      { port: config.port, env: config.nodeEnv, swagger: config.enableSwagger },
      'Arena Reserve API server listening',
    );
  });

  const razorpay = createRazorpayAdapter(config.razorpay);
  const jobs = startBackgroundJobs({ logger, razorpay });

  const shutdown = createGracefulShutdown({
    server,
    logger,
    timeoutMs: config.shutdownTimeoutMs,
    stopJobs: () => jobs.stop(),
    onComplete: (code) => process.exit(code),
  });

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    logger.fatal(
      { reason: reason instanceof Error ? reason.message : String(reason) },
      'Unhandled promise rejection',
    );
    shutdown('unhandledRejection');
  });

  process.on('uncaughtException', (err) => {
    logger.fatal({ err: err.message, stack: err.stack }, 'Uncaught exception');
    shutdown('uncaughtException');
  });
}

// Run only when invoked directly as entrypoint (not when imported by tests)
const isMainModule =
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).href;

if (isMainModule) {
  bootstrap().catch((err) => {
    console.error('Fatal startup error:', err.message);
    process.exit(1);
  });
}
