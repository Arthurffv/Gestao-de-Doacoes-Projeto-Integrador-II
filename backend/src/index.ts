import 'express-async-errors';
import cors from 'cors';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { config } from './config';
import { query } from './db';
import { HttpError, tratarErros } from './errors';
import { authRouter } from './routes/auth';
import { campanhasRouter } from './routes/campanhas';
import { itensRouter } from './routes/itens';
import { parceirosRouter } from './routes/parceiros';
import { relatoriosRouter } from './routes/relatorios';
import { triagemRouter } from './routes/triagem';
import { usuariosRouter } from './routes/usuarios';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

app.use(cors({ origin: config.corsOrigin }));
app.use(express.json({ limit: '1mb' }));

fs.mkdirSync(config.uploadDir, { recursive: true });

// --- API ---
const api = express.Router();
api.get('/health', async (_req, res) => {
  await query('SELECT 1');
  res.json({ status: 'ok' });
});
api.use('/auth', authRouter);
api.use('/usuarios', usuariosRouter);
api.use('/campanhas', campanhasRouter);
api.use('/parceiros', parceirosRouter);
api.use('/itens', itensRouter);
api.use('/itens', triagemRouter);
api.use('/relatorios', relatoriosRouter);
api.use((_req, _res) => { throw new HttpError(404, 'NAO_ENCONTRADO', 'Rota não encontrada.'); });
app.use('/api/v1', api);

// --- Front-end compilado (só existe no Docker / depois de "npm run build") ---
const publico = path.resolve(__dirname, '../public');
if (fs.existsSync(publico)) {
  app.use(
    express.static(publico, {
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );
  app.get('*', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(publico, 'index.html'));
  });
}

app.use(tratarErros);
app.listen(config.port, () => console.log(`API no ar: http://localhost:${config.port}/api/v1/health`));