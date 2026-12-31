// Writes common/version_build.ts (gitignored), which common/version.ts imports.
// The container build passes VERSION and COMMIT; a local checkout falls back to
// version.txt (kept up to date by release-please) and git.
import path from 'node:path';

const root = path.resolve(import.meta.dir, '..');

async function fromFile(): Promise<string> {
  const file = Bun.file(path.join(root, 'version.txt'));
  return (await file.exists()) ? (await file.text()).trim() : 'dev';
}

function fromGit(): string {
  try {
    const result = Bun.spawnSync(['git', 'rev-parse', '--short', 'HEAD'], { cwd: root });
    return result.success ? result.stdout.toString().trim() : 'unknown';
  } catch {
    return 'unknown';
  }
}

const version = process.env.VERSION || (await fromFile());
const commit = process.env.COMMIT?.slice(0, 7) || fromGit();

await Bun.write(
  path.join(root, 'common/version_build.ts'),
  [
    `export const BUILD_VERSION = ${JSON.stringify(version)};`,
    `export const BUILD_COMMIT = ${JSON.stringify(commit)};`,
    `export const BUILD_BUILD_DATE = ${JSON.stringify(new Date().toUTCString())};`,
    '',
  ].join('\n'),
);
