import { sendSuccess } from '../../utils/ApiResponse.js';
import { clearAuthCookies } from '../../utils/cookies.js';

export function createUserController({ userService, config }) {
  return {
    getProfile: async (req, res) => {
      const data = await userService.getProfile(req.user._id);
      return sendSuccess(res, { message: 'Profile retrieved', data });
    },

    updateProfile: async (req, res) => {
      const data = await userService.updateProfile(req.user._id, req.body);
      return sendSuccess(res, { message: 'Profile updated', data });
    },

    changePassword: async (req, res) => {
      await userService.changePassword(req.user._id, req.body);
      clearAuthCookies(res, config);
      return sendSuccess(res, {
        message: 'Password changed successfully. Please log in again.',
        data: null,
      });
    },
  };
}
