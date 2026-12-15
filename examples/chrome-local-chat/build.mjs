import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const example = new URL('./', import.meta.url);
const output = new URL('dist/', example);
const packageManifest = new URL(
  '../../packages/model-gemini/package.json',
  example,
);
const manifest = JSON.parse(await readFile(packageManifest, 'utf8'));
const chromeExport = manifest.exports?.['./chrome']?.import;
if (!chromeExport) {
  throw new Error(
    'The Gemini package must expose @agentplat/model-gemini/chrome as an ESM export.',
  );
}
const adapter = new URL(chromeExport, packageManifest);

await mkdir(output, { recursive: true });
for (const name of ['index.html', 'styles.css', 'chat.js']) {
  await copyFile(new URL(name, example), new URL(name, output));
}
await copyFile(adapter, new URL('chrome.js', output));
console.log(`Built ${fileURLToPath(output)}`);
