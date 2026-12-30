const { z } = require('zod');

const isRealDate = (s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD').refine(isRealDate, 'not a real date');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:mm');
const id = z.coerce.number().int().positive();
const ids = z.array(id).min(1, 'choose at least one person').max(200).transform((a) => [...new Set(a)]);
const optionalText = (max) => z.string().trim().max(max).nullish().transform((v) => v || null);
const phone = z.string().transform((v) => v.replace(/[\s()-]/g, '')).pipe(z.string().regex(/^\+?\d{7,15}$/, 'enter a valid phone number'));
const email = z.string().trim().toLowerCase().nullish().transform((v) => v || null).pipe(z.email('enter a valid email').max(150).nullable());
// bcrypt only reads the first 72 bytes
const password = z.string().min(8, 'use at least 8 characters').refine((v) => Buffer.byteLength(v) <= 72, 'use at most 72 characters');
const days = z.coerce.number().int().min(0).max(365);

// Longer than this is almost always a mix-up of AM and PM
const MAX_SHIFT_MINUTES = 16 * 60;
const minutesOf = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const sensibleLength = (v) => (minutesOf(v.endTime) - minutesOf(v.startTime) + 1440) % 1440 <= MAX_SHIFT_MINUTES;
const TOO_LONG = 'A shift can be at most 16 hours. Check AM and PM.';

const person = z.object({
  name: z.string().trim().min(2, 'enter the full name').max(100),
  phone,
  email: email.optional(),
  role: z.enum(['manager', 'sub_manager', 'worker'], 'choose manager, sub_manager or worker'),
  positionId: id.nullish(),
  joinDate: date.nullish(),
  weeklyOffs: z.array(z.number().int().min(0).max(6)).transform((d) => [...new Set(d)]).refine((d) => d.length < 7, 'leave at least one working day').optional(),
  clockWithoutShift: z.boolean().optional(),
  annualLeaveDays: days.optional(),
  casualLeaveDays: days.optional(),
  sickLeaveDays: days.optional(),
  shortLeavesPerMonth: z.coerce.number().int().min(0).max(31).optional(),
});

const weekdays = z.array(z.number().int().min(0).max(6)).min(1, 'choose at least one weekday').transform((d) => [...new Set(d)]);
const checklist = z.array(z.string().trim().min(1, 'a checklist line is empty').max(150)).max(50);
const sameTime = (v) => v.startTime !== v.endTime;

const maxDays = 366;
const range = (shape = {}) => z.object({ from: date, to: date, ...shape })
  .refine((v) => v.from <= v.to, 'The end date is before the start date.')
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 864e5 <= maxDays, 'Choose a range of one year or less.');

const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'use YYYY-MM');
const cents = z.number().int().min(1, 'enter an amount above zero').max(1e8, 'this amount is too high');

const taskBody = z.object({
  title: z.string().trim().min(2, 'enter a title').max(150),
  description: optionalText(2000),
  priority: z.enum(['low', 'normal', 'high']).default('normal'),
  dueAt: z.iso.datetime({ offset: true }).nullish(),
  userIds: ids,
  items: checklist.optional(),
});

module.exports = {
  login: z.object({ login: z.string().trim().min(1, 'enter your phone or email'), password: z.string().min(1, 'enter your password').max(200) }),
  language: z.object({ language: z.enum(['en', 'el']) }),
  webDevice: z.object({
    endpoint: z.url({ protocol: /^https?$/ }).max(700),
    keys: z.object({ p256dh: z.string().regex(/^[\w-]{80,100}={0,2}$/), auth: z.string().regex(/^[\w-]{20,30}={0,2}$/) }),
  }),
  webDeviceAddress: z.object({ endpoint: z.string().min(1).max(700) }),
  device: z.object({ token: z.string().trim().min(20).max(500) }),
  changePassword: z.object({ currentPassword: z.string().min(1).max(200), newPassword: password }),
  createUser: person.extend({ password }),
  updateUser: person.partial().extend({ isActive: z.boolean().optional() }),
  resetPassword: z.object({ password }),
  position: z.object({ name: z.string().trim().min(2, 'enter a name').max(60) }),
  range: range({ userId: id.optional() }),
  createShifts: z.object({
    userIds: ids, dates: z.array(date).min(1, 'choose at least one date').max(62).transform((a) => [...new Set(a)]),
    startTime: time, endTime: time, area: optionalText(80), note: optionalText(255), draft: z.boolean().default(false),
  }).refine((v) => v.startTime !== v.endTime, 'The start and end times are the same.').refine(sensibleLength, TOO_LONG),
  updateShift: z.object({ date: date.optional(), startTime: time.optional(), endTime: time.optional(), area: optionalText(80).optional(), note: optionalText(255).optional() }),
  week: z.object({ from: date, to: date }).refine((v) => v.from <= v.to && (Date.parse(v.to) - Date.parse(v.from)) / 864e5 <= 13, 'Choose two weeks or less.'),
  copyWeek: z.object({ from: date, to: date }).refine((v) => v.from !== v.to, 'Choose a different week.'),
  assignShift: z.object({ userId: id }),
  cover: z.object({ reason: z.string().trim().min(3, 'say why you cannot work this shift').max(500) }),
  staffNeed: z.object({ positionId: id, weekdays, startTime: time, endTime: time, area: optionalText(80), count: z.coerce.number().int().min(1).max(50).default(1) })
    .refine(sameTime, 'The start and end times are the same.').refine(sensibleLength, TOO_LONG),
  routine: z.object({
    title: z.string().trim().min(2, 'enter a title').max(150), description: optionalText(2000),
    priority: z.enum(['low', 'normal', 'high']).default('normal'), positionId: id.nullish().transform((v) => v ?? null),
    weekdays, items: checklist.default([]), isPaused: z.boolean().default(false),
  }),
  taskItem: z.object({ done: z.boolean() }),
  approveAttendance: z.object({ ids: z.array(id).min(1, 'choose at least one entry').max(1000) }),
  announcement: z.object({ title: z.string().trim().min(2, 'enter a title').max(150), body: z.string().trim().min(1, 'write the message').max(5000) }),
  chat: z.object({ userIds: ids, name: optionalText(80) }),
  message: z.object({ body: z.string().trim().min(1, 'write a message').max(2000) }),
  messageList: z.object({ after: z.coerce.number().int().min(0).optional(), before: id.optional() }),
  shiftRequestList: z.object({ scope: z.enum(['mine', 'team']).default('mine') }),
  createShiftRequest: z.object({
    shiftId: id, date, startTime: time, endTime: time, reason: z.string().trim().min(3, 'say why you need the change').max(500),
  }).refine((v) => v.startTime !== v.endTime, 'The start and end times are the same.').refine(sensibleLength, TOO_LONG),
  reviewShiftRequest: z.object({ status: z.enum(['approved', 'rejected']), note: optionalText(255) }),
  createAttendance: z.object({ userId: id, date, clockIn: time, clockOut: time, breakMinutes: z.coerce.number().int().min(0).max(480).optional(), note: optionalText(255) }),
  updateAttendance: z.object({ clockIn: time, clockOut: time.nullish(), breakMinutes: z.coerce.number().int().min(0).max(480).optional(), note: optionalText(255) }),
  createLeave: z.object({
    type: z.enum(['annual', 'casual', 'sick', 'unpaid', 'short']),
    startDate: date, endDate: date.optional(), startTime: time.optional(), endTime: time.optional(),
    reason: z.string().trim().min(3, 'say why you need the leave').max(500),
  }),
  reviewLeave: z.object({ status: z.enum(['approved', 'rejected']), note: optionalText(255) }),
  leaveList: z.object({ scope: z.enum(['mine', 'team']).default('mine'), status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(), userId: id.optional() }),
  leaveBalance: z.object({ userId: id.optional() }),
  stockCategory: z.object({ name: z.string().trim().min(2, 'enter a name').max(60) }),
  stockRequest: z.object({ categoryId: id, item: z.string().trim().min(2, 'enter the item').max(100), note: optionalText(255) }),
  month: z.object({ month }),
  payMonth: z.object({ month, total: z.number().int() }),
  payRate: z.object({ type: z.enum(['monthly', 'contract', 'daily']), amount: cents, startsOn: date, endsOn: date.nullish() })
    .refine((v) => v.type !== 'contract' || v.endsOn, 'Choose the last day of the contract.')
    .refine((v) => v.type !== 'contract' || v.startsOn <= v.endsOn, 'The end date is before the start date.'),
  payAdjustment: z.object({ userId: id, month, kind: z.enum(['bonus', 'fine']), amount: cents, reason: z.string().trim().min(2, 'say what it is for').max(200) }),
  task: taskBody,
  taskList: z.object({ scope: z.enum(['mine', 'team']).default('mine') }),
  taskStatus: z.object({ status: z.enum(['todo', 'in_progress', 'done']) }),
};
