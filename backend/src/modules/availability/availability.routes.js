import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { requireVerifiedOwner } from '../../middleware/authorize.js';
import { createAvailabilityService } from './availability.service.js';
import { createAvailabilityController } from './availability.controller.js';
import {
  createBlockSchema,
  deleteBlockSchema,
  getAvailabilityQuerySchema,
  listBlocksSchema,
} from './availability.validation.js';

export function createAvailabilityRouter({ authenticate }) {
  const router = Router();
  const availabilityService = createAvailabilityService();
  const controller = createAvailabilityController({ availabilityService });

  router.get(
    '/turfs/:turfId',
    validate(getAvailabilityQuerySchema),
    asyncHandler(controller.getSlots),
  );
  router.get(
    '/turfs/:turfId/blocks',
    authenticate,
    requireVerifiedOwner,
    validate(listBlocksSchema),
    asyncHandler(controller.listBlocks),
  );
  router.post(
    '/turfs/:turfId/blocks',
    authenticate,
    requireVerifiedOwner,
    validate(createBlockSchema),
    asyncHandler(controller.createBlock),
  );
  router.delete(
    '/blocks/:blockId',
    authenticate,
    requireVerifiedOwner,
    validate(deleteBlockSchema),
    asyncHandler(controller.removeBlock),
  );

  return router;
}
