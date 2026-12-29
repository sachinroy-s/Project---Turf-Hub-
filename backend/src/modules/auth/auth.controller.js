import { sendCreated, sendSuccess } from '../../utils/ApiResponse.js';
import { REFRESH_COOKIE_NAME, clearAuthCookies, setAuthCookies } from '../../utils/cookies.js';

function extractReqMeta(req) {
  return {
    deviceInfo: req.get('User-Agent') || '',
    ipAddress: req.ip || '',
  };
}

export function createAuthController({ authService, config }) {
  return {
    register: async (req, res) => {
      const { user, accessToken, refreshToken } = await authService.register(
        req.body,
        extractReqMeta(req),
      );
      setAuthCookies(res, { accessToken, refreshToken }, config);
      return sendCreated(res, {
        message: 'Registration successful. Please verify your email.',
        data: { user },
      });
    },

    login: async (req, res) => {
      const { user, accessToken, refreshToken } = await authService.login(
        req.body,
        extractReqMeta(req),
      );
      setAuthCookies(res, { accessToken, refreshToken }, config);
      return sendSuccess(res, {
        message: 'Login successful',
        data: { user },
      });
    },

    refresh: async (req, res) => {
      const rawToken = req.cookies?.[REFRESH_COOKIE_NAME];
      const { user, accessToken, refreshToken } = await authService.refreshSession(
        rawToken,
        extractReqMeta(req),
      );
      setAuthCookies(res, { accessToken, refreshToken }, config);
      return sendSuccess(res, {
        message: 'Session refreshed',
        data: { user },
      });
    },

    logout: async (req, res) => {
      const rawToken = req.cookies?.[REFRESH_COOKIE_NAME];
      await authService.logout(rawToken);
      clearAuthCookies(res, config);
      return sendSuccess(res, { message: 'Logged out successfully', data: null });
    },

    logoutAll: async (req, res) => {
      const result = await authService.logoutAll(req.user._id);
      clearAuthCookies(res, config);
      return sendSuccess(res, {
        message: 'Logged out from all devices',
        data: result,
      });
    },

    me: async (req, res) => {
      const data = await authService.getMe(req.user._id);
      return sendSuccess(res, { message: 'Authenticated user retrieved', data });
    },

    verifyEmail: async (req, res) => {
      const data = await authService.verifyEmail(req.body.token);
      return sendSuccess(res, { message: 'Email verified successfully', data });
    },

    resendVerification: async (req, res) => {
      const result = await authService.resendVerification(req.user._id);
      return sendSuccess(res, {
        message: result.alreadyVerified
          ? 'Email is already verified'
          : 'Verification email sent',
        data: result,
      });
    },

    forgotPassword: async (req, res) => {
      await authService.forgotPassword(req.body.email);
      return sendSuccess(res, {
        message: 'If an account exists for that email, a password reset link has been sent.',
        data: null,
      });
    },

    resetPassword: async (req, res) => {
      await authService.resetPassword(req.body);
      clearAuthCookies(res, config);
      return sendSuccess(res, {
        message: 'Password reset successful. Please log in with your new password.',
        data: null,
      });
    },
  };
}
