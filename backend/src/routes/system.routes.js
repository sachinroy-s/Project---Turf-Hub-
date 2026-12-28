import { Router } from 'express';
import { getDatabaseState } from '../config/db.js';
import { sendSuccess } from '../utils/ApiResponse.js';

export function createSystemRouter({ version = 'v1' } = {}) {
  const router = Router();

  router.get('/', (_req, res) => {
    return sendSuccess(res, {
      message: 'Arena Reserve API',
      data: {
        name: 'Arena Reserve API',
        version,
        status: 'operational',
        timestamp: new Date().toISOString(),
      },
    });
  });

  router.get('/health', (_req, res) => {
    return sendSuccess(res, {
      message: 'Service healthy',
      data: {
        status: 'ok',
        uptimeSeconds: Number(process.uptime().toFixed(2)),
        timestamp: new Date().toISOString(),
      },
    });
  });

  router.get('/ready', (_req, res) => {
    const db = getDatabaseState();
    if (!db.isReady) {
      return res.status(503).json({
        success: false,
        code: 'DATABASE_NOT_READY',
        message: 'Database connection is not ready',
        data: { database: db.status },
      });
    }
    return sendSuccess(res, {
      message: 'Service ready',
      data: {
        status: 'ready',
        database: db.status,
      },
    });
  });

  return router;
}
