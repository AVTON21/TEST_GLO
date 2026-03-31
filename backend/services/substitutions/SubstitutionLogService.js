const db = require('../../db');
const { stringifyJson } = require('./utils');

function logSubstitutionAction(substitutionId, action, actorId, details = {}) {
  db.prepare(`
    INSERT INTO substitution_logs (substitution_id, action, actor_id, details_json)
    VALUES (?, ?, ?, ?)
  `).run(substitutionId, action, actorId || null, stringifyJson(details, '{}'));
}

module.exports = {
  logSubstitutionAction,
};
