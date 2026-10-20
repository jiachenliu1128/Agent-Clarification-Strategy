// Build and share the Python-backed study through ngrok; stop owned processes on exit.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { pythonExecutable } from './setup-utils.js';
import { ngrokArguments } from './share-config.js';

const root = fileURLToPath(new URL('../', import.meta.url));
// Built-in env loading avoids bringing back the removed Node LLM dependencies.
try { process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const port = Number(process.env.SHARE_PORT || 3002);
const children = new Set();
let stopping = false;

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  console.log('\nStopping the study server and ngrok…');
  for (const child of children) child.kill('SIGTERM');
  const timer = setTimeout(() => {
    for (const child of children) child.kill('SIGKILL');
    process.exit(code);
  }, 3000);
  Promise.all([...children].map(child => child.exitCode !== null || child.signalCode ? Promise.resolve() : new Promise(resolve => child.once('exit', resolve))))
    .then(() => { clearTimeout(timer); process.exit(code); });
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
function run(command, args, options = {}) {
  const child = spawn(command, args, { cwd: root, stdio: 'inherit', ...options });
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
}
function finished(child) {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`Command exited with code ${code}.`)));
  });
}
async function available(number) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', error => reject(new Error(error.code === 'EADDRINUSE'
      ? `Port ${number} is already in use. Stop the old ${number === 4040 ? 'ngrok' : 'study server'} in its terminal with Ctrl+C, then run npm run share again.`
      : `Cannot listen on port ${number}: ${error.code}`)));
    server.listen(number, '127.0.0.1', resolve);
  });
  await new Promise(resolve => server.close(resolve));
}

try {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 4040) throw new Error('SHARE_PORT must be a valid port other than 4040 (default: 3002).');
  const tunnelArgs = ngrokArguments(port, process.env.NGROK_URL || '');
  await finished(run('ngrok', ['version']));
  await available(port);
  await available(4040);
  console.log('\nBuilding the study webpage…');
  // Run Vite directly so no intermediary npm process is left behind on exit.
  await finished(run(process.execPath, ['node_modules/vite/bin/vite.js', 'build']));
  if (stopping) process.exit(0);

  console.log('\nConnecting ngrok…');
  const tunnel = run('ngrok', tunnelArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  const origin = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('ngrok did not provide an HTTPS URL within 30 seconds. Check ngrok authentication and connectivity.')), 30000);
    let buffer = '';
    tunnel.once('error', error => { clearTimeout(timeout); reject(error); });
    tunnel.once('exit', code => { clearTimeout(timeout); reject(new Error(`ngrok stopped (${code}). Check the error above.`)); });
    tunnel.stderr.on('data', chunk => process.stderr.write(chunk));
    tunnel.stdout.on('data', chunk => {
      buffer += chunk.toString();
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
        try {
          const event = JSON.parse(line);
          if (event.lvl === 'eror' || event.lvl === 'error' || event.lvl === 'crit') console.error(event.err || event.msg);
          if (event.msg === 'started tunnel' && typeof event.url === 'string' && event.url.startsWith('https://')) {
            clearTimeout(timeout); resolve(new URL(event.url).origin);
          }
        } catch { /* Ignore non-JSON status lines. */ }
      }
    });
  });
  if (tunnel.exitCode !== null) throw new Error('ngrok disconnected before server startup.');
  tunnel.once('exit', () => { if (!stopping) { console.error('ngrok stopped.'); stop(1); } });
  // Share the Python app, including its results API, on the discovered HTTPS origin.
  const server = run(pythonExecutable(root), ['-m', 'backend.server'], { env: { ...process.env, PORT: String(port), PUBLIC_ORIGIN: origin } });
  server.once('error', error => { console.error(error.message); stop(1); });
  server.once('exit', () => { if (!stopping) { console.error('The study server stopped.'); stop(1); } });
  let ready = false;
  for (let i = 0; i < 40 && !stopping; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) });
      const health = await response.json();
      if (response.ok && health.ok) { ready = true; break; }
    } catch { /* Wait for Python and SQLite startup. */ }
    await delay(250);
  }
  if (!ready) throw new Error('The study server did not become ready.');
  console.log(`\nStudy is ready. Share this URL:\n\n  ${origin}\n\nLocal webpage and API: http://127.0.0.1:${port}\nResults: data/study.sqlite\nKeep this terminal running and your computer awake. Press Ctrl+C to stop both services.\n`);
} catch (error) {
  console.error(`\nUnable to start: ${error.code === 'ENOENT' ? 'ngrok is not installed or not on PATH.' : error.message}`);
  stop(1);
}
