import { createApp } from './app.js';
import { createServices } from './composition.js';
import { loadConfig } from './config/env.js';

const config = loadConfig();
const app = createApp(config, createServices(config));

export default app;
