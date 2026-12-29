import { sendCreated, sendSuccess } from '../../utils/ApiResponse.js';

export function createBookingController({ bookingService, bookingOrchestrator }) {
  return {
    quote: async (req, res) => {
      const data = await bookingOrchestrator.quoteBooking(req.body);
      return sendSuccess(res, { message: 'Booking quote calculated', data });
    },

    create: async (req, res) => {
      const data = await bookingOrchestrator.createBookingHold({
        user: req.user,
        payload: req.body,
      });
      return sendCreated(res, {
        message: 'Slot held successfully. Complete payment before hold expiry.',
        data,
      });
    },

    listMy: async (req, res) => {
      const { bookings, meta } = await bookingService.listForCustomer(req.user._id, req.query);
      return sendSuccess(res, { message: 'Bookings retrieved', data: { bookings }, meta });
    },

    getById: async (req, res) => {
      const data = await bookingService.getByIdForViewer(req.params.id, req.user);
      return sendSuccess(res, { message: 'Booking retrieved', data });
    },

    cancel: async (req, res) => {
      const data = await bookingOrchestrator.cancelBooking({
        bookingId: req.params.id,
        actor: req.user,
        reason: req.body.reason,
      });
      return sendSuccess(res, { message: 'Booking cancelled', data });
    },

    updateStatus: async (req, res) => {
      const data = await bookingOrchestrator.ownerUpdateStatus({
        bookingId: req.params.id,
        ownerUserId: req.user._id,
        status: req.body.status,
        reason: req.body.reason,
      });
      return sendSuccess(res, { message: 'Booking status updated', data });
    },
  };
}
