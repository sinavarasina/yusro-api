import 'dotenv/config';
import { createServices } from '../src/composition.js';
import { loadConfig } from '../src/config/env.js';
import { closeDatabase } from '../src/infra/db/client.js';

const config = loadConfig();
try {
  const result = await createServices(config).maintenance.run('cli-maintenance', 500);
  console.log(JSON.stringify(result, null, 2));
} finally {
  await closeDatabase();
}
