import { Turf } from './turf.model.js';
import { Category } from '../categories/category.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { slugify } from '../../utils/slugify.js';
import { parsePagination } from '../../utils/pagination.js';
import { buildPaginationMeta } from '../../utils/ApiResponse.js';

const PUBLIC_TURF_PROJECTION = '-ownerUserId -approvedBy -rejectionReason';

function sanitizePublicTurf(turfDoc) {
  const obj = typeof turfDoc.toObject === 'function' ? turfDoc.toObject() : { ...turfDoc };
  delete obj.ownerUserId;
  delete obj.approvedBy;
  delete obj.rejectionReason;
  return obj;
}

const SENSITIVE_MODERATION_FIELDS = ['name', 'location', 'categories', 'surfaceType'];
const EARTH_RADIUS_KM = 6378.1;

function resolveSort(sortKey) {
  switch (sortKey) {
    case 'price_asc':
      return { 'pricing.basePricePerSlotPaise': 1, createdAt: -1 };
    case 'price_desc':
      return { 'pricing.basePricePerSlotPaise': -1, createdAt: -1 };
    case 'rating':
      return { ratingAverage: -1, ratingCount: -1, createdAt: -1 };
    case 'newest':
    default:
      return { isFeatured: -1, createdAt: -1 };
  }
}

export function createTurfService({ media }) {
  async function ensureUniqueSlug(baseName, customSlug) {
    const base = customSlug || slugify(baseName);
    if (!base) {
      throw ApiError.badRequest('Unable to generate valid turf slug', undefined, 'INVALID_SLUG');
    }
    const existing = await Turf.findOne({ slug: base }).select('_id');
    if (!existing) return base;
    return `${base}-${Date.now().toString(36).slice(-5)}`;
  }

  async function ensureCategoriesExist(categoryIds) {
    const uniqueIds = [...new Set(categoryIds.map(String))];
    const count = await Category.countDocuments({ _id: { $in: uniqueIds }, isActive: true });
    if (count !== uniqueIds.length) {
      throw ApiError.badRequest(
        'One or more sports categories are invalid or inactive',
        undefined,
        'INVALID_CATEGORY',
      );
    }
  }

  function assertOwnership(turf, ownerUserId) {
    if (!turf.ownerUserId.equals(ownerUserId)) {
      throw ApiError.forbidden('You do not have permission to modify this turf', 'FORBIDDEN_OWNER');
    }
  }

  return {
    async listPublic(query = {}) {
      const { page, limit, skip } = parsePagination(query);
      const filter = { approvalStatus: 'approved', isActive: true };

      if (query.q) {
        filter.$text = { $search: query.q };
      }

      if (query.city) {
        filter['location.city'] = new RegExp(`^${query.city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      }

      if (query.category) {
        filter.categories = query.category;
      }

      if (query.minPrice !== undefined || query.maxPrice !== undefined) {
        filter['pricing.basePricePerSlotPaise'] = {};
        if (query.minPrice !== undefined) {
          filter['pricing.basePricePerSlotPaise'].$gte = query.minPrice;
        }
        if (query.maxPrice !== undefined) {
          filter['pricing.basePricePerSlotPaise'].$lte = query.maxPrice;
        }
      }

      if (query.amenities) {
        const list = query.amenities
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean);
        if (list.length > 0) {
          filter.amenities = { $all: list };
        }
      }

      if (query.minRating !== undefined) {
        filter.ratingAverage = { $gte: query.minRating };
      }

      if (query.featured === 'true') {
        filter.isFeatured = true;
      }

      // P1-8: Use $geoWithin + $centerSphere so geo radius safely combines with $text search
      if (query.lat !== undefined && query.lng !== undefined) {
        const radiusKm = query.radiusKm ?? 10;
        filter['location.geo'] = {
          $geoWithin: {
            $centerSphere: [[query.lng, query.lat], radiusKm / EARTH_RADIUS_KM],
          },
        };
      }

      const sort = resolveSort(query.sort);
      const [turfs, total] = await Promise.all([
        Turf.find(filter)
          .select(PUBLIC_TURF_PROJECTION)
          .populate('categories', 'name slug')
          .populate('ownerProfileId', 'businessName verificationStatus')
          .sort(sort)
          .skip(skip)
          .limit(limit),
        Turf.countDocuments(filter),
      ]);

      return {
        turfs,
        meta: buildPaginationMeta({ page, limit, total }),
      };
    },

    async getBySlug(slug) {
      const turf = await Turf.findOne({ slug, approvalStatus: 'approved', isActive: true })
        .select(PUBLIC_TURF_PROJECTION)
        .populate('categories', 'name slug')
        .populate('ownerProfileId', 'businessName verificationStatus');

      if (!turf) {
        throw ApiError.notFound('Turf not found', 'TURF_NOT_FOUND');
      }
      return { turf };
    },

    async getById(id, viewer = null) {
      const turf = await Turf.findById(id)
        .populate('categories', 'name slug')
        .populate('ownerProfileId', 'businessName verificationStatus');

      if (!turf) {
        throw ApiError.notFound('Turf not found', 'TURF_NOT_FOUND');
      }

      const isPublic = turf.approvalStatus === 'approved' && turf.isActive;
      const isAdmin = viewer?.role === 'admin';
      const isOwner = viewer?.role === 'owner' && turf.ownerUserId.equals(viewer._id);

      if (!isPublic && !isAdmin && !isOwner) {
        throw ApiError.notFound('Turf not found', 'TURF_NOT_FOUND');
      }

      return { turf: isAdmin || isOwner ? turf : sanitizePublicTurf(turf) };
    },

    async create({ ownerUserId, ownerProfileId, payload }) {
      await ensureCategoriesExist(payload.categories);
      const slug = await ensureUniqueSlug(payload.name, payload.slug);

      const turf = await Turf.create({
        ownerUserId,
        ownerProfileId,
        name: payload.name,
        slug,
        description: payload.description,
        categories: payload.categories,
        surfaceType: payload.surfaceType,
        dimensions: payload.dimensions || '',
        location: payload.location,
        amenities: payload.amenities || [],
        pricing: payload.pricing,
        operatingHours: payload.operatingHours,
        cancellationPolicy: payload.cancellationPolicy || {},
        approvalStatus: payload.submitForApproval ? 'pending' : 'draft',
        isActive: true,
      });

      return { turf };
    },

    async update({ id, ownerUserId, updates }) {
      const turf = await Turf.findById(id);
      if (!turf) {
        throw ApiError.notFound('Turf not found', 'TURF_NOT_FOUND');
      }
      assertOwnership(turf, ownerUserId);

      if (updates.categories) {
        await ensureCategoriesExist(updates.categories);
      }

      // Post-approval edit tiers (v2.1 Section 3)
      const touchedSensitive = SENSITIVE_MODERATION_FIELDS.some(
        (field) => updates[field] !== undefined,
      );

      for (const [key, value] of Object.entries(updates)) {
        turf.set(key, value);
      }

      if (turf.approvalStatus === 'approved' && touchedSensitive) {
        turf.approvalStatus = 'pending';
        turf.rejectionReason = '';
      }

      await turf.save();
      return {
        turf,
        reApprovalRequired: turf.approvalStatus === 'pending' && touchedSensitive,
      };
    },

    async deactivate({ id, ownerUserId }) {
      const turf = await Turf.findById(id);
      if (!turf) {
        throw ApiError.notFound('Turf not found', 'TURF_NOT_FOUND');
      }
      assertOwnership(turf, ownerUserId);

      turf.isActive = false;
      await turf.save();
      return { turf };
    },

    async addImage({ id, ownerUserId, fileName, mimeType, isPrimary }) {
      const turf = await Turf.findById(id);
      if (!turf) {
        throw ApiError.notFound('Turf not found', 'TURF_NOT_FOUND');
      }
      assertOwnership(turf, ownerUserId);

      const uploaded = await media.uploadImage({
        fileName,
        mimeType,
        folder: `arena-reserve/turfs/${turf._id}`,
      });

      if (isPrimary) {
        for (const img of turf.images) {
          img.isPrimary = false;
        }
      }

      turf.images.push({
        url: uploaded.url,
        publicId: uploaded.publicId,
        isPrimary: isPrimary || turf.images.length === 0,
        order: turf.images.length,
      });

      await turf.save();
      return { turf };
    },

    async removeImage({ id, ownerUserId, imageId }) {
      const turf = await Turf.findById(id);
      if (!turf) {
        throw ApiError.notFound('Turf not found', 'TURF_NOT_FOUND');
      }
      assertOwnership(turf, ownerUserId);

      const target = turf.images.id(imageId);
      if (!target) {
        throw ApiError.notFound('Image not found', 'IMAGE_NOT_FOUND');
      }

      const publicId = target.publicId;
      const wasPrimary = target.isPrimary;
      target.deleteOne();

      if (wasPrimary && turf.images.length > 0) {
        turf.images[0].isPrimary = true;
      }

      await turf.save();
      await media.deleteImage(publicId);
      return { turf };
    },
  };
}
