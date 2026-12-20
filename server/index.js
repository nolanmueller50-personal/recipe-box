import { createApp } from './app.js';
import { shutdownOcr } from './import/ocr.js';

const port = Number(process.env.PORT) || 3000;
const app = createApp();

const server = app.listen(port, () => {
  console.log(`Recipe Box is running at http://localhost:${port}`);
});

async function stop() {
  server.close();
  await shutdownOcr();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
