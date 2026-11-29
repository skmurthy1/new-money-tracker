# Money Tracker API

PostgreSQL-backed transaction API for Money Tracker.

## Endpoints

- `GET /api/health`
- `GET /api/transactions`
- `POST /api/transactions`
- `PUT /api/transactions/:id`
- `DELETE /api/transactions/:id`
- `PUT /api/transactions/sync`

Set `DATABASE_URL` and optionally `PORT` before starting the service. The API creates the `transactions` table automatically on startup.
