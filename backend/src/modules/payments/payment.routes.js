import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { requireRoles } from '../../middleware/authorize.js';
import { createPaymentService } from './payment.service.js';
import { createPaymentController } from './payment.controller.js';
import {
  createOrderSchema,
  paymentByBookingSchema,
  verifyPaymentSchema,
} from './payment.validation.js';

export function createPaymentRouter({ authenticate, razorpay }) {
  const router = Router();
  const paymentService = createPaymentService({ razorpay });
  const controller = createPaymentController({ paymentService });

  router.post(
    '/create-order',
    authenticate,
    requireRoles('customer'),
    validate(createOrderSchema),
    asyncHandler(controller.createOrder),
  );
  router.post(
    '/verify',
    authenticate,
    requireRoles('customer'),
    validate(verifyPaymentSchema),
    asyncHandler(controller.verify),
  );
  router.get(
    '/booking/:bookingId',
    authenticate,
    validate(paymentByBookingSchema),
    asyncHandler(controller.getByBooking),
  );

  return router;
}

export function createPaymentWebhookHandler({ razorpay }) {
  const paymentService = createPaymentService({ razorpay });
  const controller = createPaymentController({ paymentService });
  return asyncHandler(controller.webhook);
}
