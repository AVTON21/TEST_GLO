const db = require('../../db');
const { DEFAULT_RULES } = require('./constants');
const { parseJson, stringifyJson } = require('./utils');

const cache = new Map();

function normalizeRuleValue(value) {
  if (value === null || value === undefined) return value;
  const text = String(value).trim();
  if (!text) return text;

  if (text.startsWith('{') || text.startsWith('[')) {
    return parseJson(text, text);
  }

  if (text === 'true') return true;
  if (text === 'false') return false;
  const numeric = Number(text);
  if (!Number.isNaN(numeric) && text === String(numeric)) return numeric;
  return text;
}

function getRules(schoolId) {
  if (cache.has(schoolId)) return cache.get(schoolId);

  const rows = db.prepare('SELECT rule_key, rule_value FROM substitution_rules WHERE school_id=?').all(schoolId);
  const rules = { ...DEFAULT_RULES };
  rows.forEach((row) => {
    rules[row.rule_key] = normalizeRuleValue(row.rule_value);
  });

  cache.set(schoolId, rules);
  return rules;
}

function updateRules(schoolId, updates) {
  const upsert = db.prepare(`
    INSERT INTO substitution_rules (school_id, rule_key, rule_value, description)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(school_id, rule_key)
    DO UPDATE SET rule_value=excluded.rule_value, description=excluded.description
  `);

  Object.entries(updates || {}).forEach(([key, value]) => {
    upsert.run(schoolId, key, stringifyJson(value, String(value)), 'Обновлено через API');
  });

  cache.delete(schoolId);
  return getRules(schoolId);
}

function clearRulesCache(schoolId) {
  if (schoolId) cache.delete(schoolId);
  else cache.clear();
}

module.exports = {
  getRules,
  updateRules,
  clearRulesCache,
};
