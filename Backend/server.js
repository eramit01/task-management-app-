require('dotenv').config();
const mongoose = require('mongoose');
const { connectDB } = require('./src/config/db');
const { createApp } = require('./src/app');
const { seedDatabase } = require('./src/scripts/seed');
const { migrateDefaultStoreIfNeeded } = require('./src/scripts/migrateStores');
const { startTaskScheduler, stopTaskScheduler } = require('./src/services/taskSchedulerService');

const PORT = Number(process.env.PORT) || 5000;

async function start() {
  try {
    await connectDB();

    // Ensure initial Super Admin, sample employees, and office settings exist on first boot
    await seedDatabase({ closeConnection: false });

    // Zero-loss migration: convert existing single office location into first Store
    await migrateDefaultStoreIfNeeded();

    // Start IST recurring task generator & deadline/summary reminder scheduler
    startTaskScheduler();

    const app = createApp();
    const server = app.listen(PORT, () => {
      console.log(`[Server] Employee Task Management System running at http://localhost:${PORT}`);
      console.log(`[Server] API base URL: http://localhost:${PORT}/api/v1`);
    });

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
  } catch (err) {
    console.error('[Server] Startup error:', err.message);
    process.exit(1);
  }
}

start();
