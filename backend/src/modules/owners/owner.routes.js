import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { requireRoles } from '../../middleware/authorize.js';
import { createOwnerService } from './owner.service.js';
import { createOwnerController } from './owner.controller.js';
import { listOwnerTurfsSchema, submitVerificationSchema } from './owner.validation.js';

export function createOwnerRouter({ authenticate }) {
  const router = Router();
  const ownerService = createOwnerService();
  const controller = createOwnerController({ ownerService });

  router.use(authenticate, requireRoles('owner'));

  router.get('/profile', asyncHandler(controller.getProfile));
  router.post(
    '/verification',
    validate(submitVerificationSchema),
    asyncHandler(controller.submitVerification),
  );
  router.get('/turfs', validate(listOwnerTurfsSchema), asyncHandler(controller.listTurfs));

  return router;
}
