const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../middleware');
const { getProfileByUser } = require('../services/userContextService');

// Профиль всегда строится из актуальных данных БД по текущему пользователю.
router.get('/', authMiddleware, (req, res) => {
  const profile = getProfileByUser(req.user);
  if (!profile) {
    return res.status(404).json({ error: 'Профиль не найден' });
  }

  res.json(profile);
});

module.exports = router;
