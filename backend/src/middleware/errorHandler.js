import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { ApiError } from '../utils/ApiError.js';

function normalizeError(err) {
  if (err instanceof ApiError) {
    return err;
  }

  // Malformed JSON payload from express.json()
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return ApiError.badRequest('Malformed JSON request body', undefined, 'INVALID_JSON');
  }

  // Payload exceeded configured limit
  if (err?.type === 'entity.too.large') {
    return new ApiError(413, 'Request payload exceeds size limit', { code: 'PAYLOAD_TOO_LARGE' });
  }

  if (err instanceof ZodError) {
    const errors = err.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }));
    return ApiError.badRequest('Request validation failed', errors, 'VALIDATION_ERROR');
  }

  if (err instanceof mongoose.Error.CastError) {
    return ApiError.badRequest(`Invalid value for field '${err.path}'`, undefined, 'INVALID_ID');
  }

  if (err instanceof mongoose.Error.ValidationError) {
    const errors = Object.values(err.errors).map((e) => ({
      field: e.path,
      message: e.message,
    }));
    return ApiError.badRequest('Database validation failed', errors, 'VALIDATION_ERROR');
  }

  if (err?.code === 11000) {
    const fields = Object.keys(err.keyPattern || err.keyValue || {});
    const message =
      fields.length > 0
        ? `Duplicate value for field(s): ${fields.join(', ')}`
        : 'Duplicate resource conflict';
    return ApiError.conflict(message, 'DUPLICATE_KEY');
  }

  return new ApiError(500, 'Internal server error', {
    code: 'INTERNAL_ERROR',
    isOperational: false,
  });
}

export function createErrorHandler({ isProduction, logger }) {
  return (err, req, res, _next) => {
    const normalized = normalizeError(err);

    if (normalized.statusCode >= 500) {
      logger.error(
        {
          requestId: req.id,
          code: normalized.code,
          err: err?.message,
          stack: err?.stack,
        },
        'Unhandled server error',
      );
    }

    const body = {
      success: false,
      code: normalized.code,
      message:
        isProduction && normalized.statusCode >= 500
          ? 'Internal server error'
          : normalized.message,
      requestId: req.id,
    };

    if (normalized.errors) {
      body.errors = normalized.errors;
    }

    if (!isProduction && normalized.statusCode >= 500 && err?.stack) {
      body.stack = err.stack;
    }

    return res.status(normalized.statusCode).json(body);
  };
}
