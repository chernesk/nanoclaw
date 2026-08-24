/**
 * Resend (email) channel adapter (v2) — uses Chat SDK bridge.
 * Self-registers on import.
 */
import { createResendAdapter } from '@resend/chat-sdk-adapter';
import { Resend } from 'resend';

import { readEnvFile } from '../env.js';
import type { ChannelDefaults } from './adapter.js';
import { createChatSdkBridge } from './chat-sdk-bridge.js';
import { registerChannelAdapter } from './channel-registry.js';

/**
 * Email: every conversation is effectively a DM addressed to the bot's
 * address — the group branch is inert but required by the type. 'dm-only'
 * because email has no mention metadata.
 */
const RESEND_DEFAULTS: ChannelDefaults = {
  dm: { engageMode: 'pattern', engagePattern: '.', threads: false, unknownSenderPolicy: 'request_approval' },
  group: { engageMode: 'pattern', engagePattern: '.', threads: false, unknownSenderPolicy: 'request_approval' },
  mentions: 'dm-only',
};

registerChannelAdapter('resend', {
  factory: () => {
    const env = readEnvFile(['RESEND_API_KEY', 'RESEND_FROM_ADDRESS', 'RESEND_FROM_NAME', 'RESEND_WEBHOOK_SECRET']);
    if (!env.RESEND_API_KEY) return null;
    const resendAdapter = createResendAdapter({
      apiKey: env.RESEND_API_KEY,
      fromAddress: env.RESEND_FROM_ADDRESS,
      fromName: env.RESEND_FROM_NAME,
      webhookSecret: env.RESEND_WEBHOOK_SECRET,
    });
    // The vendored adapter's postMessage always sends subject "New message"
    // (or "Re: <original subject>" on a reply thread) — it has no parameter
    // to carry a caller-supplied subject. For outbound mail that wants a real
    // subject line, send directly with our own Resend client instead of
    // going through postMessage. decodeThreadId is public API; we do not
    // reach into the adapter's private config/client.
    const directClient = new Resend(env.RESEND_API_KEY);
    const fromHeader = env.RESEND_FROM_NAME
      ? `${env.RESEND_FROM_NAME} <${env.RESEND_FROM_ADDRESS}>`
      : env.RESEND_FROM_ADDRESS;
    return createChatSdkBridge({
      adapter: resendAdapter,
      concurrency: 'queue',
      supportsThreads: false,
      defaults: RESEND_DEFAULTS,
      async sendWithSubject(threadId, text, subject) {
        const { toAddress } = resendAdapter.decodeThreadId(threadId);
        const response = await directClient.emails.send({
          from: fromHeader,
          to: [toAddress],
          subject,
          text,
        });
        if (response.error || !response.data) {
          throw new Error(`Failed to send email: ${response.error?.message || 'Unknown error'}`);
        }
        return { id: response.data.id };
      },
    });
  },
  defaults: RESEND_DEFAULTS,
});
