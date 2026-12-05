export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(400, 'VALIDATION_ERROR', message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super(401, 'UNAUTHORIZED', message);
  }
}

export class ReauthRequiredError extends AppError {
  constructor(message = 'Sensitive action requires recent re-authentication') {
    super(403, 'REAUTH_REQUIRED', message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Insufficient permissions for this action') {
    super(403, 'FORBIDDEN', message);
  }
}

export class NotFoundError extends AppError {
  constructor(resource = 'Resource') {
    super(404, 'NOT_FOUND', `${resource} not found`);
  }
}

export class ConflictError extends AppError {
  constructor(code: string, message: string, details?: unknown) {
    super(409, code, message, details);
  }
}

export class InsufficientFundsError extends AppError {
  constructor(available: string, requested: string, currency: string) {
    super(422, 'INSUFFICIENT_FUNDS', `Insufficient available balance (${available} ${currency}) for requested amount (${requested} ${currency})`);
  }
}

export class InvalidSignatureError extends AppError {
  constructor(message = 'Invalid or expired webhook signature') {
    super(401, 'INVALID_WEBHOOK_SIGNATURE', message);
  }
}
