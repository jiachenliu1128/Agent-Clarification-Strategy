// Dependency-free helpers for runtime checks, virtualenv paths, and safe env creation.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
export function supportedNode(version) {
  const [major, minor] = version.split('.').map(Number);
  return (major === 22 && minor >= 13) || major === 24 || major >= 26;
}
export function createEnvironment(root) {
  try {
    writeFileSync(join(root, '.env'), '', { flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

// Both setup and sharing must resolve the same repo-local Python environment.
export function pythonExecutable(root, platform = process.platform) {
  return join(root, '.venv', platform === 'win32' ? 'Scripts' : 'bin', platform === 'win32' ? 'python.exe' : 'python');
}
