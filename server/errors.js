export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function requireCondition(condition, status, message) {
  if (!condition) throw new AppError(status, message);
}

export function requireRole(actor, ...roles) {
  requireCondition(actor?.active && roles.includes(actor.role), 403, 'This account cannot perform that action.');
}
