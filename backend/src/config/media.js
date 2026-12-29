import { logger as defaultLogger } from './logger.js';

/**
 * Clean Cloudinary media adapter boundary.
 * Production Cloudinary SDK transport will be configured with live keys via env.
 * In automated tests, inject a mock adapter. Never returns fake success in prod without keys.
 */
export function createMediaAdapter({ logger = defaultLogger, customAdapter } = {}) {
  return {
    async uploadImage({ fileName, buffer, folder = 'arena-reserve/turfs' }) {
      if (customAdapter?.uploadImage) {
        return customAdapter.uploadImage({ fileName, buffer, folder });
      }
      logger.warn({ fileName, folder }, 'Cloudinary adapter not configured');
      throw new Error('Media storage adapter is not configured');
    },

    async deleteImage(publicId) {
      if (customAdapter?.deleteImage) {
        return customAdapter.deleteImage(publicId);
      }
      logger.warn({ publicId }, 'Cloudinary adapter not configured for deletion');
      return { deleted: false };
    },
  };
}
