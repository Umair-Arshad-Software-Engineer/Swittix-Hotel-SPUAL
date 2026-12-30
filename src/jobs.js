// Work the server does by itself: today's repeating tasks, and reminders before a shift
const { Op } = require('sequelize');
const { sequelize, Shift, Task, TaskAssignment, TaskItem, Routine, User } = require('./models');
const { reminderMinutes } = require('./config/env');
const { today, addDays, weekday, shiftWindow, showTime } = require('./utils/time');
const notify = require('./utils/notify');

/** Gives each of today's repeating tasks to the people with a shift today. Safe to run any number of times. */
async function makeRoutineTasks() {
  const date = today();
  const routines = (await Routine.findAll({ where: { isPaused: false } })).filter((r) => r.weekdays.includes(weekday(date)));
  if (!routines.length) return;
  const shifts = await Shift.findAll({ where: { date, published: true }, include: [{ model: User, as: 'user', required: true, where: { isActive: true } }] });
  for (const routine of routines) {
    const due = shifts.filter((s) => !routine.positionId || s.user.positionId === routine.positionId);
    if (!due.length) continue;
    const dueAt = new Date(Math.max(...due.map((s) => shiftWindow(s).end)));
    await sequelize.transaction(async (transaction) => {
      const [task, isNew] = await Task.findOrCreate({
        where: { routineId: routine.id, routineDate: date },
        defaults: { title: routine.title, description: routine.description, priority: routine.priority, dueAt, createdById: routine.createdById },
        transaction,
      });
      if (isNew) await TaskItem.bulkCreate(routine.items.map((title, sortOrder) => ({ taskId: task.id, title, sortOrder })), { transaction });
      const has = (await TaskAssignment.findAll({ where: { taskId: task.id }, transaction })).map((a) => a.userId);
      const added = due.map((s) => s.userId).filter((id) => !has.includes(id));
      await TaskAssignment.bulkCreate(added.map((userId) => ({ taskId: task.id, userId })), { transaction });
      await notify(added, { type: 'task', title: 'Today’s task', body: routine.title }, transaction);
    });
  }
}

async function sendReminders(now = new Date()) {
  const soon = new Date(now.getTime() + reminderMinutes * 60000);
  const shifts = await Shift.findAll({ where: { published: true, remindedAt: null, date: { [Op.between]: [today(), addDays(today(), 1)] } } });
  for (const shift of shifts) {
    const { start } = shiftWindow(shift);
    if (start <= now || start > soon) continue;
    // Mark first, so nobody is reminded twice
    const [marked] = await Shift.update({ remindedAt: now }, { where: { id: shift.id, remindedAt: null } });
    if (marked) await notify([shift.userId], { type: 'shift', title: `Your shift starts at ${showTime(shift.startTime)}`, body: shift.area || 'See you soon.' });
  }
}

let running = false;
async function runJobs() {
  if (running) return;
  running = true;
  try {
    await makeRoutineTasks();
    await sendReminders();
  } catch (err) {
    console.error(`Reminders and repeating tasks: ${err.message}`);
  } finally {
    running = false;
  }
}

/** Runs now and then every minute */
function startJobs() {
  runJobs();
  return setInterval(runJobs, 60 * 1000);
}

module.exports = { makeRoutineTasks, sendReminders, startJobs };
