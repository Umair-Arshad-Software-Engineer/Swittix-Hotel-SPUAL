const { Op, QueryTypes } = require('sequelize');
const { sequelize, Chat, ChatMember, Message, User } = require('../models');
const { brief } = require('../utils/people');
const HttpError = require('../utils/httpError');
const { push } = require('../utils/push');

const PAGE = 50;
const withMembers = { include: [{ model: ChatMember, as: 'members', include: [brief('user')] }] };

/** Messages you have not read, from others, for each of your chats */
const unreadRows = (userId) => sequelize.query(
  `SELECT m.chat_id AS chatId, COUNT(*) AS unread FROM messages m
   JOIN chat_members c ON c.chat_id = m.chat_id AND c.user_id = :userId
   WHERE m.id > c.last_read_id AND m.user_id <> :userId GROUP BY m.chat_id`,
  { replacements: { userId }, type: QueryTypes.SELECT },
);
exports.countUnread = async (userId) => (await unreadRows(userId)).reduce((sum, r) => sum + Number(r.unread), 0);

/** Everyone you can write to */
exports.people = async (req, res) => {
  const { attributes, include } = brief('user');
  res.json({ people: await User.findAll({ where: { isActive: true, id: { [Op.ne]: req.user.id } }, attributes, include, order: [['name', 'ASC']] }) });
};

exports.list = async (req, res) => {
  const mine = (await ChatMember.findAll({ where: { userId: req.user.id }, attributes: ['chatId'] })).map((m) => m.chatId);
  const [chats, unread, lastIds] = await Promise.all([
    Chat.findAll({ where: { id: mine }, ...withMembers }),
    unreadRows(req.user.id),
    Message.findAll({ where: { chatId: mine }, attributes: [[sequelize.fn('MAX', sequelize.col('id')), 'id']], group: [sequelize.col('chat_id')], raw: true }),
  ]);
  const last = await Message.findAll({ where: { id: lastIds.map((r) => r.id) }, include: [brief('user')] });
  const list = chats
    .map((c) => ({
      ...c.toJSON(),
      unread: Number(unread.find((r) => r.chatId === c.id)?.unread || 0),
      lastMessage: last.find((m) => m.chatId === c.id) || null,
    }))
    // An empty chat between two people only shows once someone writes
    .filter((c) => c.lastMessage || c.name)
    .sort((a, b) => new Date(b.lastMessageAt || b.createdAt) - new Date(a.lastMessageAt || a.createdAt));
  res.json({ chats: list });
};

/** Opens the chat with one person (the same one every time), or starts a group */
exports.create = async (req, res) => {
  const me = req.user.id;
  const { name } = req.data;
  const others = req.data.userIds.filter((id) => id !== me);
  if (!others.length) throw new HttpError(400, 'Choose someone else to write to.');
  if (await User.count({ where: { id: others, isActive: true } }) !== others.length) throw new HttpError(400, 'Someone on the list is no longer active. Choose again.');

  if (others.length === 1 && !name) {
    const pairKey = [me, others[0]].sort((a, b) => a - b).join('-');
    const [chat] = await Chat.findOrCreate({ where: { pairKey }, defaults: { createdById: me } });
    await ChatMember.bulkCreate([me, others[0]].map((userId) => ({ chatId: chat.id, userId })), { ignoreDuplicates: true });
    return res.json({ chat: await Chat.findByPk(chat.id, withMembers) });
  }
  if (req.user.role === 'worker') throw new HttpError(403, 'Only managers can start a group.');
  if (!name) throw new HttpError(400, 'Give the group a name.');
  const id = await sequelize.transaction(async (transaction) => {
    const chat = await Chat.create({ name, createdById: me }, { transaction });
    await ChatMember.bulkCreate([me, ...others].map((userId) => ({ chatId: chat.id, userId })), { transaction });
    return chat.id;
  });
  return res.status(201).json({ chat: await Chat.findByPk(id, withMembers) });
};

/** Only members can see that a chat exists */
async function findMine(req) {
  const member = await ChatMember.findOne({ where: { chatId: req.params.id, userId: req.user.id }, include: [{ model: Chat, as: 'chat' }] });
  if (!member) throw new HttpError(404, 'This chat was not found.');
  return member;
}

/** ?after=ID  newer messages; ?before=ID  the page before; neither  the latest page. Always oldest first. */
exports.messages = async (req, res) => {
  const member = await findMine(req);
  const { after, before } = req.filters;
  const where = { chatId: member.chatId };
  if (after !== undefined) where.id = { [Op.gt]: after };
  else if (before) where.id = { [Op.lt]: before };
  const found = await Message.findAll({ where, include: [brief('user')], order: [['id', after !== undefined ? 'ASC' : 'DESC']], limit: after !== undefined ? 200 : PAGE });
  if (after === undefined) found.reverse();
  const newest = found.at(-1)?.id || 0;
  if (newest > member.lastReadId) await member.update({ lastReadId: newest });
  res.json({ messages: found, hasMore: after === undefined && found.length === PAGE });
};

exports.send = async (req, res) => {
  const member = await findMine(req);
  if (!member.chat.name) {
    const other = await ChatMember.findOne({ where: { chatId: member.chatId, userId: { [Op.ne]: req.user.id } }, include: [{ model: User, as: 'user' }] });
    if (!other?.user?.isActive) throw new HttpError(409, 'This person is no longer on the team.');
  }
  const message = await Message.create({ chatId: member.chatId, userId: req.user.id, body: req.data.body });
  await Promise.all([member.update({ lastReadId: message.id }), member.chat.update({ lastMessageAt: message.createdAt })]);
  const others = await ChatMember.findAll({ where: { chatId: member.chatId, userId: { [Op.ne]: req.user.id } }, attributes: ['userId'] });
  const text = req.data.body.length > 180 ? `${req.data.body.slice(0, 180)}…` : req.data.body;
  push(others.map((o) => o.userId), member.chat.name
    ? { type: 'chat', title: member.chat.name, body: `${req.user.name}: ${text}` }
    : { type: 'chat', title: req.user.name, body: text });
  res.status(201).json({ message: await Message.findByPk(message.id, { include: [brief('user')] }) });
};

/** The person who made a group changes its name and people */
exports.update = async (req, res) => {
  const { chat } = await findMine(req);
  if (!chat.name) throw new HttpError(400, 'Only groups can be changed.');
  if (chat.createdById !== req.user.id && req.user.role !== 'super_admin') throw new HttpError(403, 'Only the person who made this group can change it.');
  if (!req.data.name) throw new HttpError(400, 'Give the group a name.');
  const wanted = [...new Set([req.user.id, ...req.data.userIds])];
  if (await User.count({ where: { id: wanted, isActive: true } }) !== wanted.length) throw new HttpError(400, 'Someone on the list is no longer active. Choose again.');
  await sequelize.transaction(async (transaction) => {
    await chat.update({ name: req.data.name }, { transaction });
    await ChatMember.destroy({ where: { chatId: chat.id, userId: { [Op.notIn]: wanted } }, transaction });
    await ChatMember.bulkCreate(wanted.map((userId) => ({ chatId: chat.id, userId })), { transaction, ignoreDuplicates: true });
  });
  res.json({ chat: await Chat.findByPk(chat.id, withMembers) });
};

exports.leave = async (req, res) => {
  const member = await findMine(req);
  if (!member.chat.name) throw new HttpError(400, 'You can only leave a group.');
  await member.destroy();
  res.json({ message: 'You left the group.' });
};
