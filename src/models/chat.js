const { DataTypes } = require('sequelize');

module.exports = (sequelize) => ({
  Chat: sequelize.define('Chat', {
    name: { type: DataTypes.STRING(80), comment: 'Only groups have a name' },
    // "3-8" for a chat between two people, so there is only ever one
    pairKey: { type: DataTypes.STRING(30), unique: 'chat_pair' },
    lastMessageAt: { type: DataTypes.DATE },
  }, { tableName: 'chats' }),
  ChatMember: sequelize.define('ChatMember', {
    lastReadId: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  }, { tableName: 'chat_members', indexes: [{ name: 'chat_member_user', unique: true, fields: ['chat_id', 'user_id'] }] }),
  Message: sequelize.define('Message', {
    body: { type: DataTypes.STRING(2000), allowNull: false },
  }, { tableName: 'messages' }),
});
