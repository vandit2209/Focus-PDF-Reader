/** Uninstalls an installed app exactly as its Uninstall button does, then looks everywhere
 *  for leftovers: node tests/packaged-uninstall.mjs <program> <folder with a marked PDF> */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, realpath } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { planRemoval, startRemoval } from '../desktop/uninstall.mjs';
const program = resolve(process.argv[2]), folder = resolve(process.argv[3]), { platform, env } = process;
const own = { id: 'io.github.vandit2209.margin', name: 'Margin', packageName: 'margin-pdf-reader' };
const library = join(homedir(), 'Library');
const data = join(platform === 'darwin' ? join(library, 'Application Support') : platform === 'win32' ? env.APPDATA : env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Margin Desktop');

/** Anything named after the app in the places where systems keep things for apps. */
async function traces() {
  const temporary = await realpath(tmpdir()), found = [];
  const places = platform === 'darwin' ? ['', 'Application Support', 'Application Support/CrashReporter', 'Application Support/com.apple.sharedfilelist/com.apple.LSSharedFileList.ApplicationRecentDocuments', 'Caches', 'Containers', 'HTTPStorages', 'LaunchAgents', 'Logs', 'Logs/DiagnosticReports', 'Preferences', 'Preferences/ByHost', 'Saved Application State', 'WebKit'].map(p => join(library, p)).concat('/Applications', join(homedir(), 'Applications'), temporary, join(dirname(temporary), 'C'))
    : platform === 'win32' ? [env.APPDATA, env.LOCALAPPDATA, join(env.LOCALAPPDATA, 'Programs'), join(env.APPDATA, 'Microsoft/Windows/Start Menu/Programs'), join(env.USERPROFILE, 'Desktop')]
    : [join(homedir(), '.config'), join(homedir(), '.cache'), join(homedir(), '.local/share'), join(homedir(), '.local/share/applications'), '/opt', '/usr/share/applications', '/usr/bin', '/etc/apparmor.d'];
  for (const place of places) for (const name of await readdir(place).catch(() => []))
    if ((name.toLowerCase().includes(own.id) || name.startsWith(own.packageName) || name === 'Margin Desktop' || /^Margin(\.app|\.lnk|_.*\.plist|-.*\.ips| Helper.*)?$/.test(name))
      && join(place, name) !== join(library, 'Application Support/Margin')) found.push(join(place, name)); // That one is the local version's.
  if (platform === 'win32') for (const key of ['HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKCU\\Software\\Classes\\Margin.pdf', 'HKCU\\Software\\Classes\\.pdf\\OpenWithProgids'])
    for (const line of (spawnSync('reg', ['query', key, '/s'], { encoding: 'utf8' }).stdout || '').split('\n')) if (/margin/i.test(line)) found.push(line.trim());
  if (platform === 'darwin' && execFileSync('/usr/bin/defaults', ['domains'], { encoding: 'utf8' }).includes(own.id)) found.push('settings domain');
  return found;
}
const before = await traces(), pdfs = (await readdir(folder)).filter(n => n.endsWith('.pdf'));
const contents = await Promise.all(pdfs.map(n => readFile(join(folder, n))));
console.log(`before:\n  ${before.join('\n  ')}`);
const plan = await planRemoval({ ...own, program, dataDir: data, packaged: true });
console.log(`plan: ${plan.how} ${plan.app}\n  ${plan.paths.join('\n  ')}${plan.note && `\n  ${plan.note}`}`);
if (plan.how === 'package') { // Asks for a password on screen, which a check cannot give.
  execFileSync('sudo', ['dpkg', '--purge', plan.app], { stdio: 'inherit' });
  Object.assign(plan, { how: 'none', app: null });
}
if (platform === 'darwin') {
  const { app, how } = plan;
  if (how !== 'delete' || basename(app) !== 'Margin.app') throw Error('The app itself is not in the plan');
}
const last = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 500)']);
startRemoval(plan, { pid: last.pid });
let left = before;
for (let i = 0; i < 60 && left.length; i++) { await new Promise(r => setTimeout(r, 500)); left = await traces(); }
console.log(left.length ? `LEFT BEHIND:\n  ${left.join('\n  ')}` : 'nothing is left behind');
const same = (await Promise.all(pdfs.map(async (n, i) => existsSync(join(folder, n)) && contents[i].equals(await readFile(join(folder, n)))))).every(Boolean);
console.log(`${pdfs.length} marked PDF(s) ${same ? 'untouched' : 'CHANGED'}`);
process.exit(left.length || !same || !pdfs.length ? 1 : 0);
