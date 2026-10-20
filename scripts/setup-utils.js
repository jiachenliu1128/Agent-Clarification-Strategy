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
