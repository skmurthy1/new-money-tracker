const express = require('express');
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const app = express();
const port = Number(process.env.PORT || 8082);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
app.use(express.json({ limit: '2mb' }));

function findFile(root, filename) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(fullPath, filename);
      if (found) return found;
    } else if (entry.name === filename) {
      return fullPath;
    }
  }
  return null;
}

function prepareFrontend() {
  const archive = path.resolve(__dirname, '../skmurthy-money-vps.zip');
  const extractionRoot = '/tmp/money-tracker-frontend';
  if (!fs.existsSync(extractionRoot)) {
    fs.mkdirSync(extractionRoot, { recursive: true });
    execFileSync('unzip', ['-q', archive, '-d', extractionRoot]);
  }
  const indexPath = findFile(extractionRoot, 'index.html');
  if (!indexPath) throw new Error('Money Tracker index.html was not found');
  return { root: path.dirname(indexPath), html: fs.readFileSync(indexPath, 'utf8') };
}

const frontend = prepareFrontend();
const syncScript = `<script>(async function(){const originalPersist=window.persist;async function sync(){if(window.S&&Array.isArray(window.S.txns)){await fetch('/api/transactions/sync',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({transactions:window.S.txns})})}}if(typeof originalPersist==='function'){window.persist=function(){const result=originalPersist.apply(this,arguments);sync().catch(console.error);return result}}try{const response=await fetch('/api/transactions');if(response.ok){const remote=await response.json();if(window.S&&Array.isArray(window.S.txns)){if(remote.length){window.S.txns=remote;if(typeof window.render==='function')window.render()}else if(window.S.txns.length){await sync()}}}}catch(error){console.error(error)}})();</script>`;

async function initializeDatabase() {
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS transactions (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
      return;
    } catch (error) {
      if (attempt === 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

function isTransaction(value) {
  return value && typeof value === 'object' && value.id !== undefined && value.id !== null;
}

app.get('/api/health', async (_request, response) => {
  try { await pool.query('SELECT 1'); response.json({ ok: true, database: 'connected' }); }
  catch (_error) { response.status(503).json({ ok: false, database: 'unavailable' }); }
});

app.get('/api/transactions', async (_request, response) => {
  try { const result = await pool.query('SELECT data FROM transactions ORDER BY updated_at DESC'); response.json(result.rows.map((row) => row.data)); }
  catch (_error) { response.status(500).json({ error: 'Could not load transactions' }); }
});

app.post('/api/transactions', async (request, response) => {
  const transaction = request.body;
  if (!isTransaction(transaction)) return response.status(400).json({ error: 'A transaction id is required' });
  try {
    await pool.query(`INSERT INTO transactions (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`, [String(transaction.id), transaction]);
    response.status(201).json(transaction);
  } catch (_error) { response.status(500).json({ error: 'Could not save transaction' }); }
});

app.put('/api/transactions/:id', async (request, response) => {
  const transaction = request.body;
  if (!isTransaction(transaction)) return response.status(400).json({ error: 'A transaction id is required' });
  try {
    await pool.query(`INSERT INTO transactions (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`, [String(request.params.id), transaction]);
    response.json(transaction);
  } catch (_error) { response.status(500).json({ error: 'Could not update transaction' }); }
});

app.delete('/api/transactions/:id', async (request, response) => {
  try { await pool.query('DELETE FROM transactions WHERE id = $1', [String(request.params.id)]); response.status(204).end(); }
  catch (_error) { response.status(500).json({ error: 'Could not delete transaction' }); }
});

app.put('/api/transactions/sync', async (request, response) => {
  const transactions = Array.isArray(request.body.transactions) ? request.body.transactions : [];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM transactions');
    for (const transaction of transactions) {
      if (isTransaction(transaction)) await client.query('INSERT INTO transactions (id, data) VALUES ($1, $2)', [String(transaction.id), transaction]);
    }
    await client.query('COMMIT');
    response.json({ ok: true, count: transactions.length });
  } catch (_error) {
    await client.query('ROLLBACK');
    response.status(500).json({ error: 'Could not sync transactions' });
  } finally { client.release(); }
});

app.get('/', (_request, response) => response.type('html').send(frontend.html.replace('</body>', syncScript + '</body>')));
app.use(express.static(frontend.root));
app.use((_request, response) => response.status(404).json({ error: 'Not found' }));

initializeDatabase()
  .then(() => app.listen(port, '0.0.0.0', () => console.log(`Money Tracker API and frontend listening on ${port}`)))
  .catch((error) => { console.error(error); process.exit(1); });
