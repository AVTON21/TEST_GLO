const jwt = require('jsonwebtoken');
const JWT_SECRET = process.env.JWT_SECRET || 'school_secret_key_2024';

function extractToken(req) {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.split(' ')[1];
  }

  if (req.cookies && req.cookies.school_token) {
    return req.cookies.school_token;
  }

  return null;
}

// Базовая аутентификация для API: умеет читать токен и из заголовка, и из httpOnly-cookie.
function authMiddleware(req, res, next) {
  const token = extractToken(req);
  if (!token) return res.status(401).json({ error: 'Не авторизован' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = { id: decoded.userId, role: decoded.role, personId: decoded.personId, schoolId: decoded.schoolId };
    next();
  } catch {
    res.status(401).json({ error: 'Недействительный токен' });
  }
}

function teacherOnly(req, res, next) {
  if (!['teacher','admin','superadmin'].includes(req.user.role))
    return res.status(403).json({ error: 'Только для учителей' });
  next();
}

function adminOnly(req, res, next) {
  if (!['admin','superadmin'].includes(req.user.role))
    return res.status(403).json({ error: 'Только для администраторов' });
  next();
}

function superadminOnly(req, res, next) {
  if (req.user.role !== 'superadmin')
    return res.status(403).json({ error: 'Только для суперадминистратора' });
  next();
}

module.exports = { authMiddleware, teacherOnly, adminOnly, superadminOnly };
