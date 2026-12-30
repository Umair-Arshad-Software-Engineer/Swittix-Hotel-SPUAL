const { Device } = require('../models');

/** This phone now belongs to the signed-in person, whoever used it before */
exports.save = async (req, res) => {
  await Device.upsert({ token: req.data.token, userId: req.user.id });
  res.json({ message: 'Saved.' });
};

exports.remove = async (req, res) => {
  await Device.destroy({ where: { token: req.data.token, userId: req.user.id } });
  res.json({ message: 'Removed.' });
};
