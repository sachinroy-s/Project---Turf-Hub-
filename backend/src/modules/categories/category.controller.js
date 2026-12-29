import { sendCreated, sendSuccess } from '../../utils/ApiResponse.js';

export function createCategoryController({ categoryService }) {
  return {
    list: async (_req, res) => {
      const data = await categoryService.listActive();
      return sendSuccess(res, { message: 'Categories retrieved', data });
    },

    create: async (req, res) => {
      const data = await categoryService.create(req.body);
      return sendCreated(res, { message: 'Category created', data });
    },

    update: async (req, res) => {
      const data = await categoryService.update(req.params.id, req.body);
      return sendSuccess(res, { message: 'Category updated', data });
    },

    remove: async (req, res) => {
      const data = await categoryService.deactivate(req.params.id);
      return sendSuccess(res, { message: 'Category deactivated', data });
    },
  };
}
