const express = require('express');
const router = express.Router();
const { authMiddleware, adminOnly } = require('../middleware');
const {
  getSuggestions,
  getSubstitutionDetails,
  listSubstitutions,
  selectCandidate,
  assignSubstitution,
  approveSubstitution,
  rollbackSubstitution,
} = require('../services/substitutions/SubstitutionEngine');

router.get('/candidates', authMiddleware, adminOnly, (req, res) => {
  try {
    const rows = getSuggestions(req.user.schoolId, {
      absenceId: req.query.absence_id ? Number(req.query.absence_id) : null,
      date: req.query.date,
    });
    res.json(rows);
  } catch (error) {
    res.status(400).json({ error: error.message || 'Не удалось получить кандидатов на замену' });
  }
});

router.get('/suggestions', authMiddleware, adminOnly, (req, res) => {
  try {
    const suggestions = getSuggestions(req.user.schoolId, {
      absenceId: req.query.absence_id ? Number(req.query.absence_id) : null,
      date: req.query.date,
    });
    res.json(suggestions);
  } catch (error) {
    res.status(400).json({ error: error.message || 'Не удалось получить предложения' });
  }
});

router.post('/assign', authMiddleware, adminOnly, (req, res) => {
  try {
    const substitutionId = Number(req.body && req.body.substitution_id);
    if (!substitutionId) {
      return res.status(400).json({ error: 'Укажите substitution_id' });
    }
    res.json(assignSubstitution(substitutionId, req.user, req.body || {}));
  } catch (error) {
    res.status(409).json({ error: error.message || 'Не удалось назначить замену' });
  }
});

router.get('/', authMiddleware, adminOnly, (req, res) => {
  try {
    const rows = listSubstitutions(req.user.schoolId, {
      date: req.query.date,
      status: req.query.status,
    });
    res.json(rows);
  } catch (error) {
    res.status(400).json({ error: error.message || 'Не удалось получить список замен' });
  }
});

router.get('/:id', authMiddleware, adminOnly, (req, res) => {
  try {
    res.json(getSubstitutionDetails(Number(req.params.id), req.user.schoolId));
  } catch (error) {
    res.status(404).json({ error: error.message || 'Замена не найдена' });
  }
});

router.post('/:id/approve', authMiddleware, adminOnly, (req, res) => {
  try {
    res.json(approveSubstitution(Number(req.params.id), req.user));
  } catch (error) {
    res.status(409).json({ error: error.message || 'Не удалось подтвердить замену' });
  }
});

router.post('/:id/select-candidate', authMiddleware, adminOnly, (req, res) => {
  try {
    res.json(selectCandidate(Number(req.params.id), req.user, req.body || {}));
  } catch (error) {
    res.status(400).json({ error: error.message || 'Не удалось выбрать кандидата' });
  }
});

router.post('/:id/rollback', authMiddleware, adminOnly, (req, res) => {
  try {
    res.json(rollbackSubstitution(Number(req.params.id), req.user));
  } catch (error) {
    res.status(400).json({ error: error.message || 'Не удалось откатить замену' });
  }
});

module.exports = router;
