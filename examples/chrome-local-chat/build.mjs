import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const example = new URL('./', import.meta.url);
const output = new URL('dist/', example);
const adapter = new URL('../../packages/model-gemini/dist/chrome.js', example);

await mkdir(output, { recursive: true });
for (const name of ['index.html', 'styles.css', 'chat.js']) {
  await copyFile(new URL(name, example), new URL(name, output));
}
await copyFile(adapter, new URL('chrome.js', output));
console.log(`Built ${fileURLToPath(output)}`);
