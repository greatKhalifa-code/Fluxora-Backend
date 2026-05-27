/**
 * Zod validation schemas for Fluxora Backend JSON bodies.
 *
 * Issue #6 — Input validation layer (zod/io-ts) for JSON bodies
 *
 * All schemas validate at the trust boundary (public internet → API).
 * Amount fields MUST be decimal strings; numeric types are rejected to
 * prevent floating-point precision loss across the chain/API boundary.
 *
 * @module validation/schemas
 */
import { z } from 'zod';

/** Regex for valid decimal strings: optional sign, digits, optional fraction */
export const DECIMAL_STRING_REGEX = /^[+-]?\d+(\.\d+)?$/;

/** Regex for valid Stellar public keys: G followed by 55 base32 characters */
export const STELLAR_PUBLIC_KEY_REGEX = /^G[A-Z2-7]{55}$/;

/** Reusable decimal-string field schema */
function decimalStringField(fieldName: string) {
  return z
    .string({ error: `${fieldName} must be a decimal string, not a number` })
    .regex(DECIMAL_STRING_REGEX, `${fieldName} must be a valid decimal string (e.g. "100", "0.0000116")`);
}

/** Reusable Stellar public key field schema */
function stellarPublicKeyField(fieldName: string) {
  return z
    .string({ error: `${fieldName} must be a string` })
    .min(1, `${fieldName} must be a non-empty string`)
    .regex(STELLAR_PUBLIC_KEY_REGEX, `${fieldName} must be a valid Stellar public key (G...)`);
}

/**
 * Schema for POST /api/streams body.
 *
 * Service-level invariants enforced here:
 * - sender / recipient: valid Stellar public keys (G followed by 55 base32 chars)
 * - depositAmount / ratePerSecond: decimal strings only (not numbers)
 * - startTime / endTime: non-negative integers when provided
 */
export const CreateStreamSchema = z.object({
  sender: stellarPublicKeyField('sender'),
  recipient: stellarPublicKeyField('recipient'),
  /**
   * Total deposit for the stream, as a decimal string (e.g. "1000.0000000" for USDC).
   *
   * Dust threshold relationship:
   *   The Soroban contract's `withdraw_dust_threshold` MUST be strictly less than
   *   `depositAmount`. A threshold at or above the deposit makes funds permanently
   *   unclaimable because the stream balance starts at `depositAmount` and only
   *   decreases. Validate client-side before submitting the transaction:
   *
   *     threshold < depositAmount
   *
   * See docs/dust-threshold.md for the full formula and worked USDC examples.
   */
  depositAmount: decimalStringField('depositAmount')
    .refine((val) => parseFloat(val) > 0, {
      message: 'depositAmount must be a positive numeric string',
    })
    .optional(),
  /**
   * Streaming rate per second, as a decimal string (e.g. "0.0000116" for ~$1/day in USDC).
   *
   * Dust threshold relationship:
   *   The safe minimum threshold is derived from this rate and the desired withdrawal
   *   interval. For a daily withdrawal interval:
   *
   *     threshold = ratePerSecond × 86400
   *
   *   A threshold below `ratePerSecond × min_interval` allows spam withdrawals.
   *   A threshold above `ratePerSecond × stream_duration_seconds` locks all funds.
   *
   * See docs/dust-threshold.md for the full formula and validation table.
   */
  ratePerSecond: decimalStringField('ratePerSecond')
    .refine((val) => parseFloat(val) > 0, {
      message: 'ratePerSecond must be a positive numeric string',
    })
    .optional(),
  startTime: z
    .number({ error: 'startTime must be a number' })
    .int('startTime must be an integer')
    .nonnegative('startTime must be a non-negative number')
    .optional(),
  endTime: z
    .number({ error: 'endTime must be a number' })
    .int('endTime must be an integer')
    .nonnegative('endTime must be a non-negative integer')
    .optional(),
});

export type CreateStreamInput = z.infer<typeof CreateStreamSchema>;

/**
 * Schema for GET /api/streams query parameters.
 */
export const ListStreamsQuerySchema = z.object({
  limit: z
    .string()
    .regex(/^\d+$/, 'limit must be an integer between 1 and 100')
    .optional(),
  cursor: z.string().optional(),
  include_total: z.enum(['true', 'false'], {
    error: 'include_total must be true or false',
  }).optional(),
});

/**
 * Schema for DLQ list query parameters.
 */
export const DlqListQuerySchema = z.object({
  limit: z
    .string()
    .regex(/^\d+$/, 'limit must be an integer between 1 and 100')
    .optional(),
  offset: z
    .string()
    .regex(/^\d+$/, 'offset must be a non-negative integer')
    .optional(),
  topic: z.string().optional(),
});

/**
 * Parse unknown data with a Zod schema.
 * Returns a discriminated union for clean caller-side handling.
 */
export function parseBody<T>(
  schema: z.ZodSchema<T>,
  data: unknown,
): { success: true; data: T } | { success: false; issues: z.ZodIssue[] } {
  const result = schema.safeParse(data);
  if (result.success) return { success: true, data: result.data };
  return { success: false, issues: result.error.issues };
}

/** Format Zod issues into a flat error array for API responses */
export function formatZodIssues(issues: z.ZodIssue[]): Array<{ field: string; message: string }> {
  return issues.map((issue) => ({
    field: issue.path.join('.') || 'body',
    message: issue.message,
  }));
}
