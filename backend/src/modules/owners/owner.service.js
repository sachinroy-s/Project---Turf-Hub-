import { OwnerProfile } from './ownerProfile.model.js';
import { Turf } from '../turfs/turf.model.js';
import { parsePagination } from '../../utils/pagination.js';
import { buildPaginationMeta } from '../../utils/ApiResponse.js';
import { ApiError } from '../../utils/ApiError.js';

export function createOwnerService() {
  return {
    async getProfile(userId) {
      const profile = await OwnerProfile.findOne({ userId });
      return { ownerProfile: profile };
    },

    async submitVerification(userId, payload) {
      const existing = await OwnerProfile.findOne({ userId });
      if (existing && existing.verificationStatus === 'approved') {
        throw ApiError.conflict(
          'Owner profile is already approved',
          'OWNER_ALREADY_APPROVED',
        );
      }

      const updateFields = {
        businessName: payload.businessName,
        businessEmail: payload.businessEmail,
        businessPhone: payload.businessPhone,
        address: payload.address || existing?.address || {},
        taxId: payload.taxId ?? existing?.taxId ?? '',
        verificationDocuments:
          payload.verificationDocuments ?? existing?.verificationDocuments ?? [],
        verificationStatus: 'pending',
        rejectionReason: '',
        reviewedBy: null,
        reviewedAt: null,
      };

      const profile = await OwnerProfile.findOneAndUpdate(
        { userId },
        { $set: updateFields, $setOnInsert: { userId } },
        { new: true, upsert: true, runValidators: true },
      );

      return { ownerProfile: profile };
    },

    async listOwnTurfs(userId, query = {}) {
      const { page, limit, skip } = parsePagination(query);
      const filter = { ownerUserId: userId };
      if (query.approvalStatus) {
        filter.approvalStatus = query.approvalStatus;
      }

      const [turfs, total] = await Promise.all([
        Turf.find(filter)
          .populate('categories', 'name slug')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit),
        Turf.countDocuments(filter),
      ]);

      return {
        turfs,
        meta: buildPaginationMeta({ page, limit, total }),
      };
    },
  };
}
