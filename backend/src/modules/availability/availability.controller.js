import { sendCreated, sendSuccess } from '../../utils/ApiResponse.js';

export function createAvailabilityController({ availabilityService }) {
  return {
    getSlots: async (req, res) => {
      const data = await availabilityService.getSlotsForDate(req.params.turfId, req.query.date);
      return sendSuccess(res, { message: 'Availability retrieved', data });
    },

    listBlocks: async (req, res) => {
      const data = await availabilityService.listBlocks(
        req.params.turfId,
        req.user._id,
        req.query,
      );
      return sendSuccess(res, { message: 'Blocked slots retrieved', data });
    },

    createBlock: async (req, res) => {
      const data = await availabilityService.createBlock(
        req.params.turfId,
        req.user._id,
        req.body,
      );
      return sendCreated(res, { message: 'Slot blocked successfully', data });
    },

    removeBlock: async (req, res) => {
      const data = await availabilityService.removeBlock(req.params.blockId, req.user._id);
      return sendSuccess(res, { message: 'Block removed successfully', data });
    },
  };
}
