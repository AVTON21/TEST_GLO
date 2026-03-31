const express = require('express');
const router = express.Router();
const { authMiddleware, adminOnly } = require('../middleware');
const { listAbsences, createAbsence, cancelAbsence } = require('../services/substitutions/SubstitutionEngine');

router.get('/', authMiddleware, adminOnly, (req, res) => {
  const absences = listAbsences(req.user.schoolId, {
    date: req.query.date,
    status: req.query.status,
  });
  res.json(absences);
});

router.post('/', authMiddleware, adminOnly, (req, res) => {
  try {
    const result = createAbsence(req.user, req.body || {});
    res.status(result.created ? 201 : 200).json(result);
  } catch (error) {
    res.status(400).json({ error: error.message || 'Не удалось создать отсутствие' });
  }
});

function cancelAbsenceHandler(req, res) {
  try {
    const absence = cancelAbsence(Number(req.params.id), req.user);
    res.json({ success: true, absence });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Не удалось отменить отсутствие' });
  }
}

router.post('/:id/cancel', authMiddleware, adminOnly, cancelAbsenceHandler);
router.delete('/:id', authMiddleware, adminOnly, cancelAbsenceHandler);

module.exports = router;
