module.exports = (sequelize) => sequelize.define('AnnouncementRead', {}, {
  tableName: 'announcement_reads',
  indexes: [{ name: 'announcement_read_user', unique: true, fields: ['announcement_id', 'user_id'] }],
});
