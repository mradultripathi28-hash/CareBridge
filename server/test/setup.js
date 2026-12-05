// Imported first by tests so the env is set before the db module loads.
process.env.DB_DIR = process.env.DB_DIR ?? 'memory'
process.env.AUTH_RATE_MAX = '1000'
