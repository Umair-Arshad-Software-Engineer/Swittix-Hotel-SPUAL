const HttpError = require('../utils/httpError');

const check = (schema, value) => {
  const result = schema.safeParse(value ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue.path.join('.');
    throw new HttpError(400, field ? `${field}: ${issue.message}` : issue.message);
  }
  return result.data;
};

/** Checks the request against zod schemas; controllers read req.data and req.filters. */
module.exports = ({ body, query, partial } = {}) => (req, res, next) => {
  if (req.params.id !== undefined && !/^\d{1,10}$/.test(req.params.id)) throw new HttpError(404, 'Not found.');
  if (body) req.data = check(body, req.body);
  // For edits, keep only the fields that were sent, so the rest stay as they are
  if (partial) req.data = Object.fromEntries(Object.entries(req.data).filter(([key]) => key in (req.body || {})));
  if (query) req.filters = check(query, req.query);
  next();
};
