'use strict';
// Decides whether a Dependabot PR may be merged without a person (workflow waweye-auto-merge-dependabota.yml).
// Allowed: only the app's package.json / package-lock.json change, and every updated package is a patch or minor update.
// The fetch-metadata outputs "update-type" (highest of the known ones) and "directory" (wrong for "multi-…" branches)
// are not enough for that, so each package and each changed file is checked.
const fs = require('fs');

const APP_FILES = ['waweye/package.json', 'waweye/package-lock.json'];
const SAFE_TYPES = ['version-update:semver-patch', 'version-update:semver-minor'];

function decide(dependencies, files) {
  if (!Array.isArray(dependencies) || !dependencies.length) return { merge: false, reason: 'brak danych o aktualizowanych paczkach' };
  if (!files.length) return { merge: false, reason: 'PR nie zmienia żadnych plików' };
  const other = files.filter((f) => !APP_FILES.includes(f));
  if (other.length) return { merge: false, reason: `zmienia pliki spoza zależności aplikacji: ${other.join(', ')}` };
  const risky = dependencies.filter((d) => !SAFE_TYPES.includes(d.updateType));
  if (risky.length) {
    return { merge: false, reason: `aktualizacja major albo nieznanego typu: ${risky.map((d) => d.dependencyName).join(', ')}` };
  }
  return { merge: true, reason: `patch/minor w zależnościach aplikacji: ${dependencies.map((d) => d.dependencyName).join(', ')}` };
}

if (require.main === module) {
  // Input: DEPENDENCIES (JSON from fetch-metadata), argv[2] = file with the changed paths, one per line.
  const files = fs.readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean);
  const { merge, reason } = decide(JSON.parse(process.env.DEPENDENCIES || '[]'), files);
  console.log(`${merge ? 'Auto-merge' : 'Do ręcznego przeglądu'}: ${reason}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `merge=${merge}\n`);
}

module.exports = { decide };
