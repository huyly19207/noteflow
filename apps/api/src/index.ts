import http from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { createApiRouter } from './routes.js';
import { attachRealtimeWebSocket } from './ws.js';

const PORT = Number(process.env.PORT || 4000);
const ALLOWED_ORIGIN = process.env.WEB_ORIGIN || 'http://localhost:3000';

const app = express();

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'same-origin' },
  })
);

app.use(
  cors({
    origin: [ALLOWED_ORIGIN, 'http://127.0.0.1:3000', 'tauri://localhost'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  })
);

app.use(express.json({ limit: '2mb' }));
app.use('/api/v1', createApiRouter());

const server = http.createServer(app);
attachRealtimeWebSocket(server);

server.listen(PORT, () => {
  console.log(`[NoteFlow API] Listening on http://localhost:${PORT} (WS: /ws/sync)`);
});
