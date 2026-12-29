import { Category } from './category.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { slugify } from '../../utils/slugify.js';

export function createCategoryService() {
  return {
    async listActive() {
      const categories = await Category.find({ isActive: true }).sort({ sortOrder: 1, name: 1 });
      return { categories };
    },

    async create(payload) {
      const slug = payload.slug || slugify(payload.name);
      if (!slug) {
        throw ApiError.badRequest('Unable to generate valid category slug', undefined, 'INVALID_SLUG');
      }

      const exists = await Category.findOne({
        $or: [{ slug }, { name: payload.name }],
      }).select('_id');
      if (exists) {
        throw ApiError.conflict('Category with this name or slug already exists', 'CATEGORY_EXISTS');
      }

      const category = await Category.create({
        name: payload.name,
        slug,
        description: payload.description || '',
        sortOrder: payload.sortOrder ?? 0,
        isActive: true,
      });

      return { category };
    },

    async update(id, updates) {
      const category = await Category.findByIdAndUpdate(
        id,
        { $set: updates },
        { new: true, runValidators: true },
      );
      if (!category) {
        throw ApiError.notFound('Category not found', 'CATEGORY_NOT_FOUND');
      }
      return { category };
    },

    async deactivate(id) {
      const category = await Category.findByIdAndUpdate(
        id,
        { $set: { isActive: false } },
        { new: true },
      );
      if (!category) {
        throw ApiError.notFound('Category not found', 'CATEGORY_NOT_FOUND');
      }
      return { category };
    },
  };
}
