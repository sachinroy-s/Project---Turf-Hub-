import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { requireVerifiedOwner } from '../../middleware/authorize.js';
import { ACCESS_COOKIE_NAME } from '../../utils/cookies.js';
import { createTurfService } from './turf.service.js';
import { createTurfController } from './turf.controller.js';
import {
  addTurfImageSchema,
  createTurfSchema,
  deleteTurfImageSchema,
  listTurfsQuerySchema,
  turfIdParamSchema,
  turfSlugParamSchema,
  updateTurfSchema,
} from './turf.validation.js';

export function createTurfRouter({ authenticate, media }) {
  const router = Router();
  const turfService = createTurfService({ media });
  const controller = createTurfController({ turfService });

  // Attempt auth only when cookie is present so public callers still work on GET /id/:id
  const optionalAuthenticate = (req, res, next) => {
    if (!req.cookies?.[ACCESS_COOKIE_NAME]) return next();
    return authenticate(req, res, (err) => {
      if (err) return next();
      return next();
    });
  };

  // Public discovery & split routes (v2.1: /id/:id BEFORE /:slug)
  router.get('/', validate(listTurfsQuerySchema), asyncHandler(controller.list));
  router.get(
    '/id/:id',
    optionalAuthenticate,
    validate(turfIdParamSchema),
    asyncHandler(controller.getById),
  );
  router.get('/:slug', validate(turfSlugParamSchema), asyncHandler(controller.getBySlug));

  // Verified owner management endpoints
  router.post(
    '/',
    authenticate,
    requireVerifiedOwner,
    validate(createTurfSchema),
    asyncHandler(controller.create),
  );
  router.patch(
    '/:id',
    authenticate,
    requireVerifiedOwner,
    validate(updateTurfSchema),
    asyncHandler(controller.update),
  );
  router.delete(
    '/:id',
    authenticate,
    requireVerifiedOwner,
    validate(turfIdParamSchema),
    asyncHandler(controller.deactivate),
  );
  router.post(
    '/:id/images',
    authenticate,
    requireVerifiedOwner,
    validate(addTurfImageSchema),
    asyncHandler(controller.addImage),
  );
  router.delete(
    '/:id/images/:imageId',
    authenticate,
    requireVerifiedOwner,
    validate(deleteTurfImageSchema),
    asyncHandler(controller.removeImage),
  );

  return router;
}
