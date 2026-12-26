import { createServerApp } from './app.js';

const app = createServerApp();

app
  .listen()
  .then(({ url, wsUrl }) => {
    console.info(`[PawBrawl Server] HTTP listening on ${url}`);
    console.info(`[PawBrawl Server] WebSocket listening on ${wsUrl}`);
  })
  .catch((err) => {
    console.error('[PawBrawl Server] Failed to start:', err);
    process.exit(1);
  });

async function shutdown(signal: string): Promise<void> {
  console.info(`[PawBrawl Server] Received ${signal}, shutting down...`);
  await app.close();
  process.exit(0);
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
