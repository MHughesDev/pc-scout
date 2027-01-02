// Compile one customer build first. Never read signing data or contact either store.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { icon } from './scout-icon.mjs';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const config = JSON.parse(readFileSync('capacitor.config.json', 'utf8'));
assert.equal(config.appId, 'com.example.pcscout.preview');
assert.equal(config.webDir, 'dist-customer');
assert.equal(config.server, undefined);
assert.ok(existsSync('dist-customer/sw.js'), 'Run pnpm build:pwa first');
assert.ok(Number(process.versions.node.split('.')[0]) >= 24, 'Capacitor 9 needs Node.js 24+');

const cli = resolve('node_modules/@capacitor/cli/bin/capacitor');
const run = (...args) => execFileSync(process.execPath, [cli, ...args], {
  stdio: 'inherit', env: { ...process.env, CAP_TELEMETRY_DISABLED: '1' },
});
mkdirSync('native-preview', { recursive: true });
for (const target of ['android', 'ios']) {
  const path = 'native-preview/' + target;
  assert.equal(config[target].path, path);
  if (!existsSync(path)) run('add', target, ...(target === 'ios' ? ['--packagemanager', 'SPM'] : []));
  else run('sync', target);
  const root = path + (target === 'ios' ? '/App/App' : '/app/src/main/assets');
  const native = JSON.parse(readFileSync(root + '/capacitor.config.json', 'utf8'));
  assert.equal(native.appId, config.appId);
  assert.equal(native.server, undefined);
  for (const name of readdirSync(config.webDir, { recursive: true, withFileTypes: true })) {
    if (!name.isFile()) continue;
    const original = join(name.parentPath, name.name);
    const bundled = join(root, 'public', original.slice(config.webDir.length));
    assert.ok(readFileSync(original).equals(readFileSync(bundled)), 'Bundle mismatch in ' + bundled);
  }
  console.log(target + ' matches the PWA files.');
}

// Replace the template brand in the generated projects, including adaptive launchers and launch screens.
const ios = 'native-preview/ios/App/App/Assets.xcassets/';
writeFileSync(ios + 'AppIcon.appiconset/AppIcon-512@2x.png', icon(1024));
const launch = icon(2732, 0.18);
for (const file of readdirSync(ios + 'Splash.imageset')) {
  if (file.endsWith('.png')) writeFileSync(ios + 'Splash.imageset/' + file, launch);
}
const res = 'native-preview/android/app/src/main/res/';
const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [key, factor] of Object.entries(densities)) {
  const base = res + 'mipmap-' + key + '/ic_launcher';
  const regular = icon(48 * factor);
  writeFileSync(base + '.png', regular);
  writeFileSync(base + '_round.png', regular);
  writeFileSync(base + '_foreground.png', icon(108 * factor, 0.68));
}
const splash = icon(768, 0.27);
for (const dir of readdirSync(res)) {
  const file = join(res, dir, 'splash.png');
  if (dir.startsWith('drawable') && existsSync(file)) writeFileSync(file, splash);
}
console.log('Prepared disposable preview projects. No signing, upload or release.');
