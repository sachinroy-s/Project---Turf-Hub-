import { sendSuccess } from '../../utils/ApiResponse.js';

export function createOwnerController({ ownerService }) {
  return {
    getProfile: async (req, res) => {
      const data = await ownerService.getProfile(req.user._id);
      return sendSuccess(res, { message: 'Owner profile retrieved', data });
    },

    submitVerification: async (req, res) => {
      const data = await ownerService.submitVerification(req.user._id, req.body);
      return sendSuccess(res, {
        statusCode: 200,
        message: 'Verification application submitted for review',
        data,
      });
    },

    listTurfs: async (req, res) => {
      const { turfs, meta } = await ownerService.listOwnTurfs(req.user._id, req.query);
      return sendSuccess(res, {
        message: 'Owner turfs retrieved',
        data: { turfs },
        meta,
      });
    },
  };
}
