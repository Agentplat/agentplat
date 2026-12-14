import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, relative } from 'node:path';

const app = 'examples/rooms-api';
const manifest = createRequire(import.meta.url)('../package.json');
const filters = Object.keys(manifest.dependencies)
  .filter((name) => manifest.dependencies[name].startsWith('link:../../packages/'))
  .flatMap((name) => ['--filter-prod', `${name}...`]);

function pnpm(args, stdio = 'inherit') {
  return execFileSync('corepack', ['pnpm', ...filters, ...args], {
    encoding: 'utf8',
    stdio,
  });
}

const [action, output, buildPackages] = process.argv.slice(2);
switch (action) {
  case 'build':
    pnpm(['install', '--frozen-lockfile', '--network-concurrency=4']);
    pnpm(['--workspace-concurrency=2', 'run', 'build']);
    break;
  case 'install':
    pnpm(['install', '--prod', '--frozen-lockfile', '--network-concurrency=4']);
    break;
  case 'copy': {
    const packages = JSON.parse(pnpm(['list', '--depth=-1', '--json'], 'pipe'));
    function copy(source, target) {
      const destination = join(output, target);
      cpSync(source, destination, { recursive: true, verbatimSymlinks: true });
    }
    copy('node_modules/.pnpm', 'node_modules/.pnpm');
    copy(join(app, 'node_modules'), join(app, 'node_modules'));
    copy(join(app, 'package.json'), join(app, 'package.json'));
    for (const { path } of packages) {
      const target = relative(process.cwd(), path);
      mkdirSync(join(output, target), { recursive: true });
      copy(join(path, 'package.json'), join(target, 'package.json'));
      copy(join(buildPackages, basename(path), 'dist'), join(target, 'dist'));
      for (const dir of ['node_modules', 'migrations']) {
        const source = join(path, dir);
        if (existsSync(source)) copy(source, join(target, dir));
      }
    }
    break;
  }
  default:
    throw new Error(`Unknown container package action: ${action}`);
}
