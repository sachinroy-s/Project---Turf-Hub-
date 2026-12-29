export const ACCESS_COOKIE_NAME = 'ar_access_token';
export const REFRESH_COOKIE_NAME = 'ar_refresh_token';

const ACCESS_MAX_AGE_MS = 15 * 60 * 1000;

export function setAuthCookies(res, { accessToken, refreshToken }, config) {
  const baseOptions = {
    httpOnly: true,
    secure: config.cookie.secure,
    sameSite: config.cookie.sameSite,
  };

  if (accessToken) {
    res.cookie(ACCESS_COOKIE_NAME, accessToken, {
      ...baseOptions,
      path: '/',
      maxAge: ACCESS_MAX_AGE_MS,
    });
  }

  if (refreshToken) {
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
      ...baseOptions,
      path: '/api/v1/auth',
      maxAge: config.jwt.refreshTtlDays * 24 * 60 * 60 * 1000,
    });
  }
}

export function clearAuthCookies(res, config) {
  const baseOptions = {
    httpOnly: true,
    secure: config.cookie.secure,
    sameSite: config.cookie.sameSite,
  };

  res.clearCookie(ACCESS_COOKIE_NAME, { ...baseOptions, path: '/' });
  res.clearCookie(REFRESH_COOKIE_NAME, { ...baseOptions, path: '/api/v1/auth' });
}
