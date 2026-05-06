const { loadEnvFile } = require('./loadEnv');

loadEnvFile();

const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const path = require('path');

const DEFAULT_PORT = Number(process.env.PORT) || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'school_secret_key_2024';

function getRole(req) {
  try {
    const token = (req.cookies && req.cookies.school_token)
      || (req.headers.authorization && req.headers.authorization.split(' ')[1]);

    if (!token) return null;
    return jwt.verify(token, JWT_SECRET).role;
  } catch {
    return null;
  }
}

function protect(role) {
  return (req, res, next) => {
    const currentRole = getRole(req);
    if (!currentRole) {
      res.clearCookie('school_token');
      return res.redirect('/');
    }

    const roles = Array.isArray(role) ? role : [role];
    if (!roles.includes(currentRole)) return res.redirect('/');
    next();
  };
}

function createApp() {
  const app = express();
  const frontendPath = path.join(__dirname, '..', 'frontend');

  app.use(cors({ credentials: true, origin: true }));
  app.use(bodyParser.json());
  app.use(bodyParser.urlencoded({ extended: true }));
  app.use(cookieParser());

  // Раздача статических файлов для HTML-кабинетов.
  app.use('/css', express.static(path.join(frontendPath, 'css')));
  app.use('/js', express.static(path.join(frontendPath, 'js')));

  app.get('/student.html', protect('student'), (req, res) => res.sendFile(path.join(frontendPath, 'student.html')));
  app.get('/teacher.html', protect('teacher'), (req, res) => res.sendFile(path.join(frontendPath, 'teacher.html')));
  app.get('/admin.html', protect('admin'), (req, res) => res.sendFile(path.join(frontendPath, 'admin.html')));
  app.get('/parent.html', protect('parent'), (req, res) => res.sendFile(path.join(frontendPath, 'parent.html')));
  app.get('/superadmin.html', protect('superadmin'), (req, res) => res.sendFile(path.join(frontendPath, 'superadmin.html')));

  app.get('/', (req, res) => {
    const currentRole = getRole(req);
    const pages = {
      student: '/student.html',
      teacher: '/teacher.html',
      admin: '/admin.html',
      parent: '/parent.html',
      superadmin: '/superadmin.html',
    };

    if (currentRole && pages[currentRole]) return res.redirect(pages[currentRole]);
    res.sendFile(path.join(frontendPath, 'index.html'));
  });

  // API роуты сгруппированы по бизнес-доменам.
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/students', require('./routes/students'));
  app.use('/api/teachers', require('./routes/teachers'));
  app.use('/api/grades', require('./routes/grades'));
  app.use('/api/schedule', require('./routes/schedule'));
  app.use('/api/homework', require('./routes/homework'));
  app.use('/api/admin', require('./routes/admin'));
  app.use('/api/parent', require('./routes/parent'));
  app.use('/api/superadmin', require('./routes/superadmin'));
  app.use('/api/calendar', require('./routes/calendar'));
  app.use('/api/profile', require('./routes/profile'));
  app.use('/api/absences', require('./routes/absences'));
  app.use('/api/substitutions', require('./routes/substitutions'));
  app.use('/api/substitution-rules', require('./routes/substitution-rules'));
  app.use('/api/notifications', require('./routes/notifications'));
  app.use('/api/assistant', require('./routes/assistant'));

  app.use((req, res) => res.redirect('/'));
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'Ошибка сервера' });
  });

  return app;
}

function logCredentials(port) {
  console.log(`\nШкольный портал -> http://localhost:${port}\n`);
  console.log('  superadmin  / super123');
  console.log('  admin       / admin123   (Школа №34)');
  console.log('  admin1      / admin123   (Школа №1)');
  console.log('  ivanov      / 123456     (ученик №34)');
  console.log('  smirnova    / 123456     (учитель №34)');
  console.log('  ivanova_mom / 123456     (родитель №34)');
  console.log('  belov       / 123456     (ученик №1)\n');
}

function startServer(port = DEFAULT_PORT) {
  const app = createApp();
  const server = app.listen(port, () => logCredentials(port));
  return { app, server };
}

if (require.main === module) {
  startServer();
}

module.exports = {
  createApp,
  startServer,
};
