const express = require('express');
const router = express.Router();
const { authMiddleware, adminOnly } = require('../middleware');
const { getRules, updateRules } = require('../services/substitutions/SubstitutionRulesService');

router.get('/', authMiddleware, adminOnly, (req, res) => {
  res.json(getRules(req.user.schoolId));
});

router.put('/', authMiddleware, adminOnly, (req, res) => {
  try {
    const rules = updateRules(req.user.schoolId, req.body || {});
    res.json(rules);
  } catch (error) {
    res.status(400).json({ error: error.message || 'Не удалось обновить правила' });
  }
});

module.exports = router;
