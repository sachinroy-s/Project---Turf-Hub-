import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import {
  requireEmailVerified,
  requireRoles,
  requireVerifiedOwner,
} from '../../middleware/authorize.js';
import { createBookingService } from './booking.service.js';
import { createBookingOrchestrator } from './bookingOrchestrator.service.js';
import { createBookingController } from './booking.controller.js';
import {
  bookingIdParamSchema,
  cancelBookingSchema,
  createBookingSchema,
  listMyBookingsSchema,
  quoteBookingSchema,
  updateBookingStatusSchema,
} from './booking.validation.js';

export function createBookingRouter({ authenticate }) {
  const router = Router();
  const bookingService = createBookingService();
  const bookingOrchestrator = createBookingOrchestrator();
  const controller = createBookingController({ bookingService, bookingOrchestrator });

  router.use(authenticate);

  router.post('/quote', validate(quoteBookingSchema), asyncHandler(controller.quote));
  router.post(
    '/',
    requireRoles('customer'),
    requireEmailVerified,
    validate(createBookingSchema),
    asyncHandler(controller.create),
  );
  router.get(
    '/my',
    requireRoles('customer'),
    validate(listMyBookingsSchema),
    asyncHandler(controller.listMy),
  );
  router.get('/:id', validate(bookingIdParamSchema), asyncHandler(controller.getById));
  router.patch('/:id/cancel', validate(cancelBookingSchema), asyncHandler(controller.cancel));
  router.patch(
    '/:id/status',
    requireVerifiedOwner,
    validate(updateBookingStatusSchema),
    asyncHandler(controller.updateStatus),
  );

  return router;
}
