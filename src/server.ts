import 'dotenv/config';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createServices } from './composition.js';
import { loadConfig } from './config/env.js';

const config = loadConfig();
const app = createApp(config, createServices(config));

serve({ fetch: app.fetch, port: config.port }, (info: { port: number }) => {
  console.log(`YUSRO API listening on http://localhost:${info.port}`);
});

export default app;
