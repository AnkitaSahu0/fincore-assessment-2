import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/database.js';
import { requireAuth, requireReauthMiddleware, requireRoles } from '../../middleware/auth.js';
import { sendSuccess } from '../../middleware/context.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { reverseLedgerTransaction } from '../ledger/ledger.service.js';
import { dispatchSandboxNotification } from '../notifications/notifications.service.js';

export const disputesRouter = Router();

const createDisputeSchema = z.object({
  transferId: z.string().uuid().optional(),
  paymentIntentId: z.string().uuid().optional(),
  reasonCode: z.enum([
    'UNAUTHORIZED_ACTIVITY',
    'DUPLICATE_CHARGE',
    'INCORRECT_AMOUNT',
    'SERVICE_NOT_RECEIVED',
    'OTHER',
  ]),
  description: z.string().min(10).max(1000),
});

const resolveDisputeSchema = z.object({
  decision: z.enum(['UNDER_REVIEW', 'RESOLVED_REFUNDED', 'REJECTED']),
  resolutionNotes: z.string().min(3).max(500),
});

disputesRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const isStaff = ['support_agent', 'operations_analyst', 'finance_admin', 'platform_admin'].includes(
      req.user!.role,
    );
    const rows = await query(
      `SELECT d.*, u.email AS customer_email, u.full_name AS customer_name
       FROM disputes d
       JOIN users u ON u.id = d.user_id
       ${isStaff ? '' : 'WHERE d.user_id = $1'}
       ORDER BY d.created_at DESC
       LIMIT 50`,
      isStaff ? [] : [req.user!.id],
    );
    sendSuccess(req, res, 200, rows.rows);
  } catch (err) {
    next(err);
  }
});

disputesRouter.post('/', requireAuth, async (req, res, next) => {
  try {
    const parsed = createDisputeSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid dispute payload', parsed.error.flatten());
    }
    const d = parsed.data;
    if (!d.transferId && !d.paymentIntentId) {
      throw new ValidationError('Either transferId or paymentIntentId is required');
    }

    let disputedAmount = '';
    let currency = 'USD';

    if (d.transferId) {
      const tRes = await query<{ user_id: string; amount: string; currency: string; status: string }>(
        `SELECT user_id, amount::text, currency, status FROM transfers WHERE id = $1`,
        [d.transferId],
      );
      const t = tRes.rows[0];
      if (!t) throw new NotFoundError('Transfer');
      if (t.user_id !== req.user!.id) throw new ForbiddenError('Cannot dispute another user transfer');
      if (t.status !== 'SETTLED') throw new ConflictError('INVALID_TRANSFER_STATE', 'Only SETTLED transfers can be disputed');
      disputedAmount = t.amount;
      currency = t.currency;
    } else if (d.paymentIntentId) {
      const pRes = await query<{ user_id: string; amount: string; currency: string; status: string }>(
        `SELECT user_id, amount::text, currency, status FROM payment_intents WHERE id = $1`,
        [d.paymentIntentId],
      );
      const p = pRes.rows[0];
      if (!p) throw new NotFoundError('Payment intent');
      if (p.user_id !== req.user!.id) throw new ForbiddenError('Cannot dispute another user payment intent');
      disputedAmount = p.amount;
      currency = p.currency;
    }

    const created = await query<{ id: string }>(
      `INSERT INTO disputes (user_id, transfer_id, payment_intent_id, reason_code, description, disputed_amount, currency, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'OPEN')
       RETURNING id`,
      [
        req.user!.id,
        d.transferId ?? null,
        d.paymentIntentId ?? null,
        d.reasonCode,
        d.description.trim(),
        disputedAmount,
        currency,
      ],
    );

    await recordAudit({
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'DISPUTE_OPENED',
      resourceType: 'dispute',
      resourceId: created.rows[0].id,
      requestId: req.requestId,
      ipAddress: req.ip,
      metadata: { reasonCode: d.reasonCode, disputedAmount, currency },
    });

    sendSuccess(req, res, 201, {
      id: created.rows[0].id,
      status: 'OPEN',
      disputedAmount,
      currency,
      reasonCode: d.reasonCode,
    });
  } catch (err) {
    next(err);
  }
});

disputesRouter.patch(
  '/:id/resolve',
  requireAuth,
  requireRoles('support_agent', 'operations_analyst', 'finance_admin', 'platform_admin'),
  requireReauthMiddleware('DISPUTE_RESOLVE'),
  async (req, res, next) => {
    try {
      const parsed = resolveDisputeSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError('Invalid dispute resolution payload', parsed.error.flatten());
      }
      const { decision, resolutionNotes } = parsed.data;

      const updated = await withTransaction(async (client) => {
        const dRes = await client.query<{
          id: string;
          user_id: string;
          transfer_id: string | null;
          status: string;
          disputed_amount: string;
          currency: string;
        }>(`SELECT * FROM disputes WHERE id = $1 FOR UPDATE`, [req.params.id]);
        const dispute = dRes.rows[0];
        if (!dispute) throw new NotFoundError('Dispute');
        if (['RESOLVED_REFUNDED', 'REJECTED'].includes(dispute.status)) {
          throw new ConflictError('DISPUTE_ALREADY_CLOSED', `Dispute is already ${dispute.status}`);
        }

        let refundLedgerTxId: string | null = null;
        if (decision === 'RESOLVED_REFUNDED' && dispute.transfer_id) {
          const tRes = await client.query<{ ledger_transaction_id: string | null; status: string }>(
            `SELECT ledger_transaction_id, status FROM transfers WHERE id = $1 FOR UPDATE`,
            [dispute.transfer_id],
          );
          const tr = tRes.rows[0];
          if (tr && tr.status === 'SETTLED' && tr.ledger_transaction_id) {
            const rev = await reverseLedgerTransaction(
              client,
              tr.ledger_transaction_id,
              `Dispute ${dispute.id} resolved in customer favor`,
              req.user!.id,
              req.requestId,
            );
            refundLedgerTxId = rev.transactionId;
            await client.query(`UPDATE transfers SET status = 'REVERSED', updated_at = NOW() WHERE id = $1`, [
              dispute.transfer_id,
            ]);
          }
        }

        await client.query(
          `UPDATE disputes
           SET status = $2, assigned_to = $3, resolution_notes = $4, refund_ledger_transaction_id = $5, updated_at = NOW()
           WHERE id = $1`,
          [dispute.id, decision, req.user!.id, resolutionNotes, refundLedgerTxId],
        );

        await recordAudit(
          {
            actorUserId: req.user!.id,
            actorRole: req.user!.role,
            action: `DISPUTE_${decision}`,
            resourceType: 'dispute',
            resourceId: dispute.id,
            requestId: req.requestId,
            ipAddress: req.ip,
            metadata: { resolutionNotes, refundLedgerTxId },
          },
          client,
        );

        return { id: dispute.id, userId: dispute.user_id, status: decision, refundLedgerTxId };
      });

      await dispatchSandboxNotification(`dispute-${updated.id}-${updated.status}`, {
        userId: updated.userId,
        channel: 'EMAIL',
        recipient: 'customer-notification@sandbox.fincore',
        subject: `Dispute Update: ${updated.status}`,
        body: `Your dispute ${updated.id} has been updated to ${updated.status}. Notes: ${resolutionNotes}`,
        correlationId: req.requestId,
      });

      sendSuccess(req, res, 200, updated);
    } catch (err) {
      next(err);
    }
  },
);
