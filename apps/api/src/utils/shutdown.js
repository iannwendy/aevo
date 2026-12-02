/**
 * Graceful Process Shutdown & Connection Draining Utility
 * Handles SIGTERM / SIGINT idempotently so Docker / Kubernetes restarts drain
 * in-flight HTTP requests, Socket.IO rooms, Prisma pools, and Redis connections cleanly.
 */
function createGracefulShutdownHandler({
  server,
  io = null,
  prisma = null,
  redisClient = null,
  closeRedis = null,
  closeEventBus = null,
  name = 'aevo-api',
  exitFn = (code) => process.exit(code),
  forceTimeoutMs = 8000,
} = {}) {
  let shuttingDown = false;

  return async function handleShutdown(signal = 'SIGTERM') {
    if (shuttingDown) return;
    shuttingDown = true;

    const forceTimer = setTimeout(() => {
      console.error(`[${name}] Forced exit after ${forceTimeoutMs}ms graceful shutdown timeout`);
      exitFn(1);
    }, forceTimeoutMs);
    forceTimer.unref?.();

    console.log(`[${name}] Received ${signal}, draining active connections...`);

    try {
      if (io && typeof io.close === 'function') {
        await new Promise((resolve) => io.close(() => resolve()));
      }

      if (server && typeof server.close === 'function') {
        await new Promise((resolve) => server.close(() => resolve()));
      }

      if (prisma && typeof prisma.$disconnect === 'function') {
        await prisma.$disconnect().catch(() => {});
      }

      if (typeof closeEventBus === 'function') {
        await closeEventBus().catch(() => {});
      }

      if (typeof closeRedis === 'function') {
        await closeRedis().catch(() => {});
      } else if (
        redisClient &&
        redisClient.status === 'ready' &&
        typeof redisClient.quit === 'function'
      ) {
        await redisClient.quit().catch(() => {});
      }
    } finally {
      clearTimeout(forceTimer);
      exitFn(0);
    }
  };
}

function registerGracefulShutdown(options = {}) {
  const handler = createGracefulShutdownHandler(options);
  process.once('SIGTERM', () => {
    handler('SIGTERM');
  });
  process.once('SIGINT', () => {
    handler('SIGINT');
  });
  return handler;
}

module.exports = {
  createGracefulShutdownHandler,
  registerGracefulShutdown,
};
