import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { createUserService } from './user.service.js';
import { createUserController } from './user.controller.js';
import { changePasswordSchema, updateProfileSchema } from './user.validation.js';

export function createUserRouter({ config, authenticate }) {
  const router = Router();
  const userService = createUserService({ config });
  const controller = createUserController({ userService, config });

  router.use(authenticate);

  router.get('/profile', asyncHandler(controller.getProfile));
  router.patch('/profile', validate(updateProfileSchema), asyncHandler(controller.updateProfile));
  router.patch(
    '/change-password',
    validate(changePasswordSchema),
    asyncHandler(controller.changePassword),
  );

  return router;
}
