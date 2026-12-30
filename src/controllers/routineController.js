const { Routine, Position } = require('../models');
const { brief } = require('../utils/people');
const HttpError = require('../utils/httpError');
const { makeRoutineTasks } = require('../jobs');

const details = { include: [{ model: Position, as: 'position', attributes: ['id', 'name'] }, brief('createdBy')] };

exports.list = async (req, res) => res.json({ routines: await Routine.findAll({ ...details, order: [['title', 'ASC']] }) });

async function checkPosition({ positionId }) {
  if (positionId && !(await Position.findByPk(positionId))) throw new HttpError(400, 'Choose a job role from the list.');
}

async function find(id) {
  const routine = await Routine.findByPk(id);
  if (!routine) throw new HttpError(404, 'This repeating task was not found.');
  return routine;
}

exports.create = async (req, res) => {
  await checkPosition(req.data);
  const { id } = await Routine.create({ ...req.data, createdById: req.user.id });
  await makeRoutineTasks(); // so today's shifts get it at once
  res.status(201).json({ routine: await Routine.findByPk(id, details) });
};

exports.update = async (req, res) => {
  const routine = await find(req.params.id);
  await checkPosition(req.data);
  await routine.update(req.data);
  await makeRoutineTasks();
  res.json({ routine: await Routine.findByPk(routine.id, details) });
};

/** Stops it repeating. Tasks it already made stay. */
exports.remove = async (req, res) => {
  await (await find(req.params.id)).destroy();
  res.json({ message: 'Repeating task deleted.' });
};
