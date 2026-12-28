import { ApiError } from '../utils/ApiError.js';

/**
 * Reusable Zod validation middleware for req.body, req.query, and/or req.params.
 * Replaces parsed segments with validated/stripped values.
 */
export function validate(schemas = {}) {
  return (req, _res, next) => {
    const errors = [];

    for (const target of ['params', 'query', 'body']) {
      const schema = schemas[target];
      if (!schema) continue;

      const parsed = schema.safeParse(req[target]);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          errors.push({
            field: [target, ...issue.path].join('.'),
            message: issue.message,
          });
        }
      } else {
        req[target] = parsed.data;
      }
    }

    if (errors.length > 0) {
      return next(ApiError.badRequest('Request validation failed', errors, 'VALIDATION_ERROR'));
    }

    return next();
  };
}
