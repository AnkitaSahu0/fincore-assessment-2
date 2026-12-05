import { query } from '../../db/database.js';
import { enqueueIdempotentJob, registerJobHandler } from '../../jobs/queue.js';

export interface NotificationPayload {
  userId?: string | null;
  channel: 'EMAIL' | 'SMS';
  recipient: string;
  subject?: string;
  body: string;
  correlationId?: string;
}

registerJobHandler('SEND_SANDBOX_NOTIFICATION', async (payload) => {
  await query(
    `INSERT INTO notification_outbox (user_id, channel, recipient, subject, body, status, attempts, correlation_id)
     VALUES ($1, $2, $3, $4, $5, 'SENT_SANDBOX', 1, $6)`,
    [
      (payload.userId as string) ?? null,
      payload.channel as string,
      payload.recipient as string,
      (payload.subject as string) ?? null,
      payload.body as string,
      (payload.correlationId as string) ?? null,
    ],
  );
});

export async function dispatchSandboxNotification(
  dedupKey: string,
  payload: NotificationPayload,
): Promise<void> {
  await enqueueIdempotentJob(`notify:${dedupKey}`, 'SEND_SANDBOX_NOTIFICATION', {
    ...payload,
  });
}
