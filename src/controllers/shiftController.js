const { Op } = require('sequelize');
const { sequelize, Shift, Leave, User, CoverRequest } = require('../models');
const { rolesBelow } = require('../config/roles');
const { brief, findManaged, findManagedMany } = require('../utils/people');
const { today, showDate, showTime } = require('../utils/time');
const HttpError = require('../utils/httpError');
const notify = require('../utils/notify');

const describe = (s) => `${showDate(s.date)}, ${showTime(s.startTime)} to ${showTime(s.endTime)}`;

const fullDayLeaves = (userIds, dates) => Leave.findAll({
  where: {
    userId: userIds, status: 'approved', type: { [Op.ne]: 'short' },
    startDate: { [Op.lte]: dates.at(-1) }, endDate: { [Op.gte]: dates[0] },
  },
});

const waitingCover = { model: CoverRequest, as: 'coverRequests', required: false, where: { status: 'pending' } };

/** ?from&to            your own shifts
 *  ?from&to&userId=ID  one person you manage
 *  /shifts/team        everyone you manage */
exports.list = async (req, res) => {
  const { from, to, userId } = req.filters;
  if (userId && userId !== req.user.id) await findManaged(req.user, userId);
  const isMe = !userId || userId === req.user.id;
  const shifts = await Shift.findAll({
    // Your own drafts stay hidden until they are published
    where: { userId: userId || req.user.id, date: { [Op.between]: [from, to] }, ...(isMe && { published: true }) },
    include: [brief('user'), waitingCover], order: [['date', 'ASC'], ['startTime', 'ASC']],
  });
  res.json({ shifts });
};

exports.listTeam = async (req, res) => {
  const { from, to } = req.filters;
  const user = { ...brief('user', true), where: { role: rolesBelow(req.user.role) } };
  const shifts = await Shift.findAll({
    where: { date: { [Op.between]: [from, to] } }, include: [user, waitingCover], order: [['date', 'ASC'], ['startTime', 'ASC']],
  });
  res.json({ shifts });
};

/** Gives the same shift to several people on several dates */
exports.create = async (req, res) => {
  const { userIds, startTime, endTime, area, note, draft } = req.data;
  const dates = [...req.data.dates].sort();
  if (dates[0] < today()) throw new HttpError(400, 'Shifts can only be planned for today or later.');
  const users = await findManagedMany(req.user, userIds);
  const nameOf = (id) => users.find((u) => u.id === id).name;

  const taken = await Shift.findOne({ where: { userId: userIds, date: dates } });
  if (taken) throw new HttpError(409, `${nameOf(taken.userId)} already has a shift on ${showDate(taken.date)}. Nothing was saved.`);
  const leaves = await fullDayLeaves(userIds, dates);
  for (const leave of leaves) {
    const clash = dates.find((d) => d >= leave.startDate && d <= leave.endDate);
    if (clash) throw new HttpError(409, `${nameOf(leave.userId)} is on leave on ${showDate(clash)}. Nothing was saved.`);
  }

  await sequelize.transaction(async (transaction) => {
    await Shift.bulkCreate(
      userIds.flatMap((userId) => dates.map((date) => ({ userId, date, startTime, endTime, area, note, published: !draft, createdById: req.user.id }))),
      { transaction },
    );
    if (draft) return;
    await notify(userIds, {
      type: 'shift',
      title: dates.length === 1 ? 'New shift' : `${dates.length} new shifts`,
      body: `${showDate(dates[0])}${dates.length > 1 ? ` to ${showDate(dates.at(-1))}` : ''}, ${showTime(startTime)} to ${showTime(endTime)}`,
    }, transaction);
  });
  res.status(201).json({ created: userIds.length * dates.length });
};

async function findShift(req) {
  const shift = await Shift.findByPk(req.params.id, { include: [{ model: User, as: 'user' }] });
  if (!shift) throw new HttpError(404, 'This shift was not found.');
  await findManaged(req.user, shift.userId);
  return shift;
}

exports.update = async (req, res) => {
  const shift = await findShift(req);
  shift.set(req.data);
  if (shift.startTime === shift.endTime) throw new HttpError(400, 'The start and end times are the same.');
  if (shift.changed('date')) {
    if (shift.date < today()) throw new HttpError(400, 'Shifts can only be planned for today or later.');
    if ((await fullDayLeaves([shift.userId], [shift.date])).length) throw new HttpError(409, `${shift.user.name} is on leave on ${showDate(shift.date)}.`);
  }
  if (shift.changed('date') || shift.changed('startTime')) shift.remindedAt = null;
  await shift.save();
  if (shift.published) await notify([shift.userId], { type: 'shift', title: 'Shift changed', body: describe(shift) });
  res.json({ shift });
};

exports.remove = async (req, res) => {
  const shift = await findShift(req);
  await shift.destroy();
  if (shift.published && shift.date >= today()) await notify([shift.userId], { type: 'shift', title: 'Shift removed', body: describe(shift) });
  res.json({ message: 'Shift removed.' });
};
