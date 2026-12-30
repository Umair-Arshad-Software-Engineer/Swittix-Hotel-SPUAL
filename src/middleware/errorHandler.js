const HttpError = require('../utils/httpError');

const DUPLICATES = {
  user_phone: 'Someone already uses this phone number.',
  user_email: 'Someone already uses this email.',
  stock_category_name: 'That category already exists.',
  position_name: 'That job role already exists.',
  shift_user_date: 'This person already has a shift on that date.',
  attendance_user_date: 'There is already a time entry for that date.',
};

const notFound = (req, res) => res.status(404).json({ message: 'Not found.' });

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) return res.status(err.status).json({ message: err.message });
  if (err.name === 'SequelizeUniqueConstraintError') {
    const text = `${err.parent?.sqlMessage || ''}`;
    const key = Object.keys(DUPLICATES).find((k) => text.includes(k));
    return res.status(409).json({ message: DUPLICATES[key] || 'This already exists.' });
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'The request is not valid JSON.' });
  console.error(err);
  return res.status(500).json({ message: 'Something went wrong on the server. Try again.' });
}

module.exports = { notFound, errorHandler };
