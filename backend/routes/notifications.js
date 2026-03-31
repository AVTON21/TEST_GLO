const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../middleware');
const db = require('../db');
const { parseJson } = require('../services/substitutions/utils');

router.get('/', authMiddleware, (req, res) => {
  const rows = db.prepare(`
    SELECT *
    FROM notifications
    WHERE user_id=?
      ${''}
    ORDER BY created_at DESC
    LIMIT 30
  `).all(req.user.id);

  const type = req.query.type;
  const filtered = type ? rows.filter((row) => row.type === type) : rows;
  res.json(filtered.map((row) => ({
    ...row,
    payload: parseJson(row.payload_json, {}),
  })));
});

router.post('/:id/read', authMiddleware, (req, res) => {
  db.prepare('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?').run(req.params.id, req.user.id);
  res.json({ success: true });
});

module.exports = router;
