require('dotenv').config();
const mongoose = require('mongoose');
const { connectDB } = require('./src/config/db');
const { createApp } = require('./src/app');
const { seedDatabase } = require('./src/scripts/seed');
const { migrateDefaultStoreIfNeeded } = require('./src/scripts/migrateStores');
const { startTaskScheduler, stopTaskScheduler } = require('./src/services/taskSchedulerService');

const PORT = Number(process.env.PORT) || 5000;

global.__ETMS_STARTUP_STATUS = {
  dbConnected: false,
  initialized: false,
  lastError: null,
};

async function initDatabaseWithRetry() {
  try {
    await connectDB();
    global.__ETMS_STARTUP_STATUS.dbConnected = true;
    global.__ETMS_STARTUP_STATUS.lastError = null;

    if (!global.__ETMS_STARTUP_STATUS.initialized) {
      await seedDatabase({ closeConnection: false });
      await migrateDefaultStoreIfNeeded();
      startTaskScheduler();
      global.__ETMS_STARTUP_STATUS.initialized = true;
    }
  } catch (err) {
    global.__ETMS_STARTUP_STATUS.dbConnected = false;
    global.__ETMS_STARTUP_STATUS.lastError = err?.message || 'Database connection failed';
    console.error('[Server] Database init error (will retry in 10s):', global.__ETMS_STARTUP_STATUS.lastError);
    setTimeout(initDatabaseWithRetry, 10000).unref();
  }
}

function start() {
  const app = createApp();
  const server = app.listen(PORT, () => {
    console.log(`[Server] Employee Task Management System running at http://localhost:${PORT}`);
    console.log(`[Server] API base URL: http://localhost:${PORT}/api/v1`);
  });

  // Connect to MongoDB & run seed/migration without blocking HTTP startup
  initDatabaseWithRetry();

  // Graceful shutdown for Hostinger / PM2 / Docker restarts
  const shutdown = async (signal) => {
    console.log(`[Server] Received ${signal}. Shutting down gracefully...`);
    stopTaskScheduler();
    server.close(async () => {
      try {
        await mongoose.connection.close();
      } catch {
        // ignore
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    console.error('[Server] Unhandled promise rejection:', reason);
  });
}

start();
