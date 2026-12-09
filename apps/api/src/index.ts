import 'dotenv/config';
import { createNoteFlowServer } from './app.js';
import { createStorageRepository } from './repository/index.js';

const PORT = Number(process.env.PORT || 4000);

async function bootstrap() {
  const repo = await createStorageRepository();
  const { server, securityStore, closeRealtime } = createNoteFlowServer(repo);

  server.listen(PORT, () => {
    console.log(
      `[NoteFlow API] Listening on http://localhost:${PORT} (WS: /ws/sync | Storage: ${repo.driverName} | SecurityStore: ${securityStore.backend})`
    );
  });

  const shutdown = async () => {
    await closeRealtime();
    server.close();
    await repo.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

bootstrap().catch((err) => {
  console.error('[NoteFlow API] Fatal startup error:', err);
  process.exit(1);
});
