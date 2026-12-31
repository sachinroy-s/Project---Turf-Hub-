import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api/v1';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

/**
 * Single-flight refresh mutex: ensures ONLY ONE POST /auth/refresh request
 * is ever in flight at a time when parallel requests return 401.
 */
let activeRefreshPromise = null;
let onSessionExpiredCallback = null;

export function setOnSessionExpired(callback) {
  onSessionExpiredCallback = callback;
}

const SKIP_REFRESH_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
  '/auth/verify-email',
  '/auth/forgot-password',
  '/auth/reset-password',
];

function shouldSkipRefresh(url = '') {
  return SKIP_REFRESH_PATHS.some((path) => url.includes(path));
}

export async function refreshAccessSession() {
  if (!activeRefreshPromise) {
    activeRefreshPromise = apiClient
      .post('/auth/refresh')
      .then((res) => res.data)
      .finally(() => {
        activeRefreshPromise = null;
      });
  }
  return activeRefreshPromise;
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const status = error.response?.status;

    if (
      status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !shouldSkipRefresh(originalRequest.url)
    ) {
      originalRequest._retry = true;
      try {
        await refreshAccessSession();
        return apiClient(originalRequest);
      } catch (refreshError) {
        if (typeof onSessionExpiredCallback === 'function') {
          onSessionExpiredCallback();
        }
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  },
);

/**
 * Extracts a clean user-facing error message from standard Arena Reserve error envelopes.
 */
export function getApiErrorMessage(error, fallback = 'Something went wrong. Please try again.') {
  const data = error?.response?.data;
  if (data?.message) return data.message;
  if (error?.message === 'Network Error') {
    return 'Cannot reach the server. Please check your connection.';
  }
  return fallback;
}

export function getApiFieldErrors(error) {
  const errors = error?.response?.data?.errors;
  if (!Array.isArray(errors)) return {};
  return errors.reduce((acc, item) => {
    const key = String(item.field || '').replace(/^(body|query|params)\./, '');
    if (key) acc[key] = item.message;
    return acc;
  }, {});
}
