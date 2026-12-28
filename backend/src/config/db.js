import mongoose from 'mongoose';
import { logger as defaultLogger } from './logger.js';

const READY_STATE_LABELS = Object.freeze({
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
});

let listenersAttached = false;

function attachConnectionListeners(logger) {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on('connected', () => {
    logger.info({ db: mongoose.connection.name }, 'MongoDB connected');
  });

  mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB disconnected');
  });

  mongoose.connection.on('error', (err) => {
    logger.error({ err: err.message }, 'MongoDB connection error');
  });
}

export function getDatabaseState() {
  const code = mongoose.connection.readyState;
  return {
    code,
    status: READY_STATE_LABELS[code] || 'unknown',
    isReady: code === 1,
  };
}

export async function connectDatabase(mongodbUri, { logger = defaultLogger, serverSelectionTimeoutMS = 5000 } = {}) {
  if (!mongodbUri) {
    throw new Error('MONGODB_URI is required to connect to MongoDB');
  }

  attachConnectionListeners(logger);

  mongoose.set('strictQuery', true);

  await mongoose.connect(mongodbUri, {
    serverSelectionTimeoutMS,
  });

  return mongoose.connection;
}

export async function disconnectDatabase({ logger = defaultLogger } = {}) {
  if (mongoose.connection.readyState === 0) {
    return;
  }
  await mongoose.disconnect();
  logger.info('MongoDB disconnected gracefully');
}
