const express = require('express');
const { Pool } = require('pg');

const app = express();
const port = Number(process.env.PORT || 8082);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

app.use(express.json({ limit: '2mb' }));

async function initializeDatabase() {
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS transactions (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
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
  try {
    await pool.query('SELECT 1');
    response.json({ ok: true, database: 'connected' });
  } catch (_error) {
    response.status(503).json({ ok: false, database: 'unavailable' });
  }
});

app.get('/api/transactions', async (_request, response) => {
  try {
    const result = await pool.query('SELECT data FROM transactions ORDER BY updated_at DESC');
    response.json(result.rows.map((row) => row.data));
  } catch (_error) {
    response.status(500).json({ error: 'Could not load transactions' });
  }
});

app.post('/api/transactions', async (request, response) => {
  const transaction = request.body;
  if (!isTransaction(transaction)) {
    return response.status(400).json({ error: 'A transaction id is required' });
  }

  try {
    await pool.query(
      `INSERT INTO transactions (id, data) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      [String(transaction.id), transaction]
    );
    return response.status(201).json(transaction);
  } catch (_error) {
    return response.status(500).json({ error: 'Could not save transaction' });
  }
});

app.put('/api/transactions/:id', async (request, response) => {
  const transaction = request.body;
  if (!isTransaction(transaction)) {
    return response.status(400).json({ error: 'A transaction id is required' });
  }

  try {
    await pool.query(
      `INSERT INTO transactions (id, data) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      [String(request.params.id), transaction]
    );
    return response.json(transaction);
  } catch (_error) {
    return response.status(500).json({ error: 'Could not update transaction' });
  }
});

app.delete('/api/transactions/:id', async (request, response) => {
  try {
    await pool.query('DELETE FROM transactions WHERE id = $1', [String(request.params.id)]);
    return response.status(204).end();
  } catch (_error) {
    return response.status(500).json({ error: 'Could not delete transaction' });
  }
});

app.put('/api/transactions/sync', async (request, response) => {
  const transactions = Array.isArray(request.body.transactions) ? request.body.transactions : [];
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM transactions');

    for (const transaction of transactions) {
      if (!isTransaction(transaction)) continue;
      await client.query(
        'INSERT INTO transactions (id, data) VALUES ($1, $2)',
        [String(transaction.id), transaction]
      );
    }

    await client.query('COMMIT');
    return response.json({ ok: true, count: transactions.length });
  } catch (_error) {
    await client.query('ROLLBACK');
    return response.status(500).json({ error: 'Could not sync transactions' });
  } finally {
    client.release();
  }
});

app.use((_request, response) => response.status(404).json({ error: 'Not found' }));

initializeDatabase()
  .then(() => app.listen(port, '0.0.0.0', () => {
    console.log(`Money Tracker API listening on ${port}`);
  }))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
