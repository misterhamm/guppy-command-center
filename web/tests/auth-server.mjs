import express from '../../server/node_modules/express/index.js';
import session from '../../server/node_modules/express-session/index.js';
import bcrypt from '../../server/node_modules/bcryptjs/index.js';
import { createAuth } from '../../server/auth.js';
import { buildTasks, buildCalendar } from '../../server/mockData.js';

const app = express();
app.use('/api', createAuth({
  username: 'chris', passwordHash: bcrypt.hashSync('browser-test-only', 4),
  sessionSecret: 'b'.repeat(64), origin: 'http://127.0.0.1:8799',
}, { store: new session.MemoryStore(), secure: false, loginLimit: 100, passwordLimit: 100, persistPasswordHash: async () => {} }));
app.get('/api/tasks', (_req, res) => res.json({ tasks: buildTasks(), source: 'test-fixture' }));
app.get('/api/calendar', (_req, res) => res.json({ weeks: buildCalendar(), source: 'test-fixture' }));
app.use(express.static(new URL('../.test-build', import.meta.url).pathname));
app.listen(8799, '127.0.0.1');
