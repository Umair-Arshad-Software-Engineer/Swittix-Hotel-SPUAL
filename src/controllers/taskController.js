const { Op } = require('sequelize');
const { sequelize, Task, TaskAssignment, TaskItem, User } = require('../models');
const { rolesBelow, outranks } = require('../config/roles');
const { brief, findManagedMany } = require('../utils/people');
const HttpError = require('../utils/httpError');
const notify = require('../utils/notify');

const details = [brief('createdBy'), { model: TaskAssignment, as: 'assignments', include: [brief('user')] },
  { model: TaskItem, as: 'items', separate: true, order: [['sortOrder', 'ASC'], ['id', 'ASC']], include: [{ model: User, as: 'doneBy', attributes: ['id', 'name'] }] }];

exports.list = async (req, res) => {
  let where = {};
  if (req.filters.scope === 'team') {
    if (req.user.role === 'worker') throw new HttpError(403, 'Your role does not allow this.');
    const rows = await TaskAssignment.findAll({
      attributes: ['taskId'],
      include: [{ model: User, as: 'user', attributes: [], required: true, where: { role: rolesBelow(req.user.role) } }],
    });
    where = { id: [...new Set(rows.map((r) => r.taskId))] };
  } else {
    const rows = await TaskAssignment.findAll({ attributes: ['taskId'], where: { userId: req.user.id } });
    where = { id: rows.map((r) => r.taskId) };
  }
  const tasks = await Task.findAll({ where, include: details, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 300 });
  res.json({ tasks });
};

/** The same task, made by the same person for the same people in the last minute: a repeated press, not a new task */
async function findRepeat(makerId, { title, description, priority, dueAt }, userIds) {
  const recent = await Task.findAll({
    where: { createdById: makerId, title, priority, createdAt: { [Op.gte]: new Date(Date.now() - 60000) } }, include: details,
  });
  const people = (ids) => [...ids].sort((a, b) => a - b).join();
  const time = (d) => (d ? new Date(d).getTime() : null);
  return recent.find((t) => t.description === description && time(t.dueAt) === time(dueAt)
    && people(t.assignments.map((a) => a.userId)) === people(userIds));
}

exports.create = async (req, res) => {
  const { userIds, items = [], ...data } = req.data;
  await findManagedMany(req.user, userIds);
  const repeat = await findRepeat(req.user.id, data, userIds);
  if (repeat) return res.json({ task: repeat });
  const id = await sequelize.transaction(async (transaction) => {
    const task = await Task.create({ ...data, createdById: req.user.id }, { transaction });
    await TaskAssignment.bulkCreate(userIds.map((userId) => ({ taskId: task.id, userId })), { transaction });
    await TaskItem.bulkCreate(items.map((title, sortOrder) => ({ taskId: task.id, title, sortOrder })), { transaction });
    await notify(userIds, { type: 'task', title: 'New task', body: task.title }, transaction);
    return task.id;
  });
  return res.status(201).json({ task: await Task.findByPk(id, { include: details }) });
};

/** The person who made the task, or anyone above them, can change it */
async function findEditable(req) {
  const task = await Task.findByPk(req.params.id, { include: details });
  if (!task) throw new HttpError(404, 'This task was not found.');
  const maker = task.createdBy;
  if (req.user.role !== 'super_admin' && maker?.id !== req.user.id && !(maker && outranks(req.user, maker))) {
    throw new HttpError(403, 'Only the person who made this task, or someone above them, can change it.');
  }
  return task;
}

/** Saves a changed checklist. Lines that stay keep their ticks. */
async function replaceItems(task, titles, transaction) {
  const old = [...task.items];
  const next = titles.map((title, sortOrder) => {
    const i = old.findIndex((x) => x.title === title);
    const same = i < 0 ? null : old.splice(i, 1)[0];
    return { taskId: task.id, title, sortOrder, doneAt: same?.doneAt || null, doneById: same?.doneById || null };
  });
  await TaskItem.destroy({ where: { taskId: task.id }, transaction });
  await TaskItem.bulkCreate(next, { transaction });
}

/** Anyone on the task, or a leader who can change it, ticks a line of its checklist */
exports.setItem = async (req, res) => {
  const { done } = req.data;
  const mine = await TaskAssignment.findOne({ where: { taskId: req.params.id, userId: req.user.id } });
  if (!mine && req.user.role === 'worker') throw new HttpError(404, 'This task is not on your list.');
  if (!mine) await findEditable(req);
  const item = await TaskItem.findOne({ where: { id: Number(req.params.itemId) || 0, taskId: req.params.id } });
  if (!item) throw new HttpError(404, 'This line was not found. The checklist may have changed.');
  if (done !== Boolean(item.doneAt)) await item.update({ doneAt: done ? new Date() : null, doneById: done ? req.user.id : null });
  res.json({ task: await Task.findByPk(req.params.id, { include: details }) });
};

exports.update = async (req, res) => {
  const task = await findEditable(req);
  const { userIds, items, ...data } = req.data;
  await sequelize.transaction(async (transaction) => {
    await task.update(data, { transaction });
    if (items) await replaceItems(task, items, transaction);
    if (!userIds) return;
    const current = task.assignments.map((a) => a.userId);
    const added = userIds.filter((id) => !current.includes(id));
    const removed = current.filter((id) => !userIds.includes(id));
    if (added.length) await findManagedMany(req.user, added);
    await TaskAssignment.destroy({ where: { taskId: task.id, userId: removed }, transaction });
    await TaskAssignment.bulkCreate(added.map((userId) => ({ taskId: task.id, userId })), { transaction });
    await notify(added, { type: 'task', title: 'New task', body: task.title }, transaction);
  });
  res.json({ task: await Task.findByPk(task.id, { include: details }) });
};

exports.remove = async (req, res) => {
  await (await findEditable(req)).destroy();
  res.json({ message: 'Task deleted.' });
};

/** Someone updates their own progress on a task */
exports.setMyStatus = async (req, res) => {
  const { status } = req.data;
  const assignment = await TaskAssignment.findOne({ where: { taskId: req.params.id, userId: req.user.id }, include: [{ model: Task, as: 'task' }] });
  if (!assignment) throw new HttpError(404, 'This task is not on your list.');
  const finished = status === 'done' && assignment.status !== 'done';
  await assignment.update({ status, completedAt: status === 'done' ? assignment.completedAt || new Date() : null });
  if (finished && assignment.task.createdById) {
    await notify([assignment.task.createdById], { type: 'task', title: `${req.user.name} finished a task`, body: assignment.task.title });
  }
  res.json({ task: await Task.findByPk(req.params.id, { include: details }) });
};
