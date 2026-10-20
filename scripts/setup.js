// Install Python and frontend dependencies, preserve local settings, and build the study.
// No third-party imports: this command must work before npm dependencies exist.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { supportedNode, createEnvironment, pythonExecutable } from './setup-utils.js';
const root = fileURLToPath(new URL('../', import.meta.url));

function run(command, args) {
  const child = spawnSync(command, args, {cwd: root, stdio: 'inherit', env: process.env});
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(`${command} failed. Fix the error above, then rerun npm run setup.`);
}
function npm(args) {
  const cli = process.env.npm_execpath;
  if (!cli) throw new Error('Run this installer with npm run setup.');
  run(process.execPath, [cli, ...args]);
}
try {
  if (!supportedNode(process.versions.node)) throw new Error(`Node ${process.versions.node} is not supported. Install Node.js 24 LTS.`);
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  console.log('Checking Python 3.12+ and installing the locked backend dependencies…');
  run(python, ['-c', 'import sys; assert sys.version_info >= (3,12), "Python 3.12+ is required"']);
  // venv preserves an existing environment; pip applies the tested lock file.
  run(python, ['-m', 'venv', '.venv']);
  run(pythonExecutable(root), ['-m', 'pip', 'install', '-r', 'requirements.lock']);
  console.log('Installing the locked frontend dependencies…');
  npm(['ci', '--include=dev']);
  console.log(createEnvironment(root) ? 'Created empty .env; Jetstream model defaults are enabled.' : 'Existing .env preserved.');
  console.log('Building the webpage…');
  npm(['run', 'build']);
  console.log('\nSetup complete.\nLocal development: npm run dev\nBuilt app: npm start\nTests: npm test\nPublic sharing: npm run share\n\nThe default model endpoint requires running on a Jetstream VM. Other inference endpoints can be configured with LLM_BASE_URL, LLM_MODEL, and optionally LLM_API_KEY.\nSQLite is created automatically when the Python backend starts. Sharing requires ngrok installed and authenticated; NGROK_URL optionally sets your assigned domain.');
} catch (error) {
  console.error(`\nSetup failed: ${error.message}`);
  process.exitCode = 1;
}
