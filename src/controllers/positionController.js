const { Position, User } = require('../models');
const HttpError = require('../utils/httpError');

exports.list = async (req, res) => res.json({ positions: await Position.findAll({ order: [['name', 'ASC']] }) });

exports.create = async (req, res) => res.status(201).json({ position: await Position.create({ name: req.data.name }) });

exports.remove = async (req, res) => {
  const position = await Position.findByPk(req.params.id);
  if (!position) throw new HttpError(404, 'This job role was not found.');
  const inUse = await User.count({ where: { positionId: position.id } });
  if (inUse) throw new HttpError(409, `${inUse} ${inUse === 1 ? 'person has' : 'people have'} this job role. Change theirs first.`);
  await position.destroy();
  res.json({ message: 'Job role removed.' });
};
