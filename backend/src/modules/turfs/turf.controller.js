import { sendCreated, sendSuccess } from '../../utils/ApiResponse.js';

export function createTurfController({ turfService }) {
  return {
    list: async (req, res) => {
      const { turfs, meta } = await turfService.listPublic(req.query);
      return sendSuccess(res, {
        message: 'Turfs retrieved',
        data: { turfs },
        meta,
      });
    },

    getBySlug: async (req, res) => {
      const data = await turfService.getBySlug(req.params.slug);
      return sendSuccess(res, { message: 'Turf retrieved', data });
    },

    getById: async (req, res) => {
      const data = await turfService.getById(req.params.id, req.user || null);
      return sendSuccess(res, { message: 'Turf retrieved', data });
    },

    create: async (req, res) => {
      const data = await turfService.create({
        ownerUserId: req.user._id,
        ownerProfileId: req.ownerProfile._id,
        payload: req.body,
      });
      return sendCreated(res, { message: 'Turf created', data });
    },

    update: async (req, res) => {
      const data = await turfService.update({
        id: req.params.id,
        ownerUserId: req.user._id,
        updates: req.body,
      });
      return sendSuccess(res, {
        message: data.reApprovalRequired
          ? 'Turf updated and resubmitted for approval'
          : 'Turf updated',
        data,
      });
    },

    deactivate: async (req, res) => {
      const data = await turfService.deactivate({
        id: req.params.id,
        ownerUserId: req.user._id,
      });
      return sendSuccess(res, { message: 'Turf deactivated', data });
    },

    addImage: async (req, res) => {
      const data = await turfService.addImage({
        id: req.params.id,
        ownerUserId: req.user._id,
        ...req.body,
      });
      return sendCreated(res, { message: 'Image added', data });
    },

    removeImage: async (req, res) => {
      const data = await turfService.removeImage({
        id: req.params.id,
        ownerUserId: req.user._id,
        imageId: req.params.imageId,
      });
      return sendSuccess(res, { message: 'Image removed', data });
    },
  };
}
