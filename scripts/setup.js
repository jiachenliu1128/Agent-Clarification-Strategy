// No third-party imports: this runs before dependencies have been installed.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { supportedNode, createEnvironment } from './setup-utils.js';
const root = fileURLToPath(new URL('../', import.meta.url));
function npm(args) {
  const cli = process.env.npm_execpath;
  if (!cli) throw new Error('Run this installer with npm run setup.');
  const child = spawnSync(process.execPath, [cli, ...args], {
    cwd: root, stdio: 'inherit', env: process.env,
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(`npm ${args.join(' ')} failed. Fix the error above, then rerun npm run setup.`);
}
try {
  if (!supportedNode(process.versions.node)) throw new Error(`Node ${process.versions.node} is not supported. Install Node.js 24 LTS, then rerun npm run setup.`);
  console.log('Installing the locked project dependencies…');
  npm(['ci', '--include=dev']);
  console.log(createEnvironment(root) ? 'Created empty .env. Add OPENAI_API_KEY to enable AI chat.' : 'Existing .env preserved.');
  console.log('Building the webpage…');
  npm(['run', 'build']);
  console.log('\nSetup complete.\n\nLocal development: npm run dev\nBuilt app: npm start (http://127.0.0.1:3001 by default)\nTests: npm test\nPublic sharing: npm run share\n\nTo enable AI chat, set OPENAI_API_KEY in .env. Sharing requires ngrok installed and authenticated on this computer. Set NGROK_URL to your own assigned domain if desired.\nSQLite is created automatically when the backend starts.');
} catch (error) {
  console.error(`\nSetup failed: ${error.message}`);
  process.exitCode = 1;
}
