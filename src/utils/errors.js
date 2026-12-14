'use strict';

class HttpError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields; // optional { fieldName: 'message' } for form errors
  }
}

const badRequest = (message, fields) => new HttpError(400, message, fields);
const unauthorized = (message = 'Please log in to continue.') => new HttpError(401, message);
const forbidden = (message = 'You do not have permission to do this.') => new HttpError(403, message);
const notFound = (message = 'Not found.') => new HttpError(404, message);
const conflict = (message, fields) => new HttpError(409, message, fields);

module.exports = { HttpError, badRequest, unauthorized, forbidden, notFound, conflict };
