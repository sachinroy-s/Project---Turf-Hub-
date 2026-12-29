import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { requireRoles } from '../../middleware/authorize.js';
import { createCategoryService } from './category.service.js';
import { createCategoryController } from './category.controller.js';
import {
  categoryIdParamSchema,
  createCategorySchema,
  updateCategorySchema,
} from './category.validation.js';

export function createCategoryRouter({ authenticate }) {
  const router = Router();
  const categoryService = createCategoryService();
  const controller = createCategoryController({ categoryService });

  router.get('/', asyncHandler(controller.list));
  router.post(
    '/',
    authenticate,
    requireRoles('admin'),
    validate(createCategorySchema),
    asyncHandler(controller.create),
  );
  router.patch(
    '/:id',
    authenticate,
    requireRoles('admin'),
    validate(updateCategorySchema),
    asyncHandler(controller.update),
  );
  router.delete(
    '/:id',
    authenticate,
    requireRoles('admin'),
    validate(categoryIdParamSchema),
    asyncHandler(controller.remove),
  );

  return router;
}
