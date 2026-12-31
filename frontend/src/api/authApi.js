import { apiClient } from './axiosInstance.js';

export const authApi = {
  async register(payload) {
    const { data } = await apiClient.post('/auth/register', payload);
    return data.data;
  },

  async login(payload) {
    const { data } = await apiClient.post('/auth/login', payload);
    return data.data;
  },

  async logout() {
    const { data } = await apiClient.post('/auth/logout');
    return data;
  },

  async logoutAll() {
    const { data } = await apiClient.post('/auth/logout-all');
    return data.data;
  },

  async me() {
    const { data } = await apiClient.get('/auth/me');
    return data.data;
  },

  async verifyEmail(token) {
    const { data } = await apiClient.post('/auth/verify-email', { token });
    return data.data;
  },

  async resendVerification() {
    const { data } = await apiClient.post('/auth/resend-verification');
    return data.data;
  },

  async forgotPassword(email) {
    const { data } = await apiClient.post('/auth/forgot-password', { email });
    return data;
  },

  async resetPassword({ token, password }) {
    const { data } = await apiClient.post('/auth/reset-password', { token, password });
    return data;
  },
};
