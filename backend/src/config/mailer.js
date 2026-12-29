import { logger as defaultLogger } from './logger.js';

/**
 * Clean email adapter boundary for transactional notifications.
 * Production SMTP/Resend transport will be wired in Phase 11.
 * Never logs raw tokens in production.
 */
export function createMailer({ logger = defaultLogger, isProduction = false, customSender } = {}) {
  return {
    async sendMail({ to, subject, text, html, meta = {} }) {
      if (typeof customSender === 'function') {
        return customSender({ to, subject, text, html, meta });
      }

      if (isProduction) {
        logger.info({ to, subject }, 'Transactional email queued (SMTP adapter pending)');
      } else {
        logger.debug({ to, subject, meta }, 'Dev email dispatch');
      }

      return { accepted: true, mode: isProduction ? 'queued' : 'dev-log' };
    },
  };
}
