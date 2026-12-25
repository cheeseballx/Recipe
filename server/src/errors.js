export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const notFound = (what) => new ApiError(404, 'not_found', `${what} nicht gefunden`);
export const badRequest = (message, details) => new ApiError(400, 'validation_error', message, details);
export const conflict = (message, details) => new ApiError(409, 'conflict', message, details);
