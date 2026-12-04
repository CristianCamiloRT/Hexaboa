'use strict';
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { paths, configDir } = require('./config');
const { providers } = require('./providers');

/*
 * Lee / escribe el PATH de usuario (HKCU\Environment) conservando el tipo REG_EXPAND_SZ
 * y avisa a Windows (WM_SETTINGCHANGE) para que las terminales nuevas vean el cambio.
 * Los datos viajan por variables de entorno del proceso hijo: nada se interpola en el script.
 */
const PS_SCRIPT = `
$ErrorActionPreference = 'Stop'
$opt = [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames
$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
if ($env:HEXABOA_ACTION -eq 'set') {
  $k.SetValue('Path', $env:HEXABOA_NEW_PATH, [Microsoft.Win32.RegistryValueKind]::ExpandString)
  Add-Type -Namespace Hexaboa -Name Native -MemberDefinition '[DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Auto)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);'
  $r = [UIntPtr]::Zero
  [void][Hexaboa.Native]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, 'Environment', 2, 3000, [ref]$r)
}
$u = [string]$k.GetValue('Path', '', $opt)
$m = [string][Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment').GetValue('Path', '', $opt)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
@{ user = $u; machine = $m } | ConvertTo-Json -Compress
`;

function powershell(extraEnv = {}) {
  const encoded = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { env: { ...process.env, ...extraEnv }, windowsHide: true, timeout: 30000 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(`No se pudo acceder a las variables de entorno: ${(stderr || err.message).trim()}`));
        try {
          resolve(JSON.parse(stdout.trim().split('\n').pop()));
        } catch {
          reject(new Error('Respuesta inesperada al leer las variables de entorno'));
        }
      });
  });
}

const split = (p) => String(p || '').split(';').map((s) => s.trim()).filter(Boolean);
const expand = (s) => s.replace(/%([^%]+)%/g, (m, n) => {
  const key = Object.keys(process.env).find((k) => k.toLowerCase() === n.toLowerCase());
  return key ? process.env[key] : m;
});
const norm = (s) => path.normalize(expand(s)).replace(/[\\/]+$/, '').toLowerCase();

function managedEntries() {
  return [paths.current('node'), paths.current('python'), path.join(paths.current('python'), 'Scripts')];
}

const npmGlobalDir = () => path.join(process.env.APPDATA || '', 'npm');

function describe(dir) {
  const d = dir.toLowerCase();
  if (d.startsWith(paths.home.toLowerCase())) return 'Hexaboa';
  if (d.includes('\\nvm')) return 'nvm-windows';
  if (d.includes('.pyenv') || d.includes('pyenv-win')) return 'pyenv-win';
  if (d.includes('\\microsoft\\windowsapps')) return 'alias de Microsoft Store';
  if (d.includes('\\volta')) return 'Volta';
  if (d.includes('\\fnm')) return 'fnm';
  if (d.includes('conda')) return 'Conda';
  if (d.includes('\\scoop')) return 'Scoop';
  if (d.includes('\\chocolatey')) return 'Chocolatey';
  if (d.includes('\\program files')) return 'instalador oficial';
  return 'otra instalación';
}

function resolveCommand(name, dirs) {
  for (const d of dirs) {
    for (const ext of ['.com', '.exe', '.bat', '.cmd']) {
      const file = path.join(d.dir, name + ext);
      if (fs.existsSync(file)) return { file, scope: d.scope, dir: d.dir };
    }
  }
  return null;
}

/** Diagnóstico: qué ejecutará realmente una terminal nueva al escribir node / python. */
async function status() {
  const raw = await powershell();
  const user = split(raw.user);
  const machine = split(raw.machine);
  const managed = managedEntries().map(norm);
  const userNorm = user.map(norm);
  const integrated = managed.every((m) => userNorm.includes(m));
  // Windows compone el PATH efectivo como: sistema + usuario.
  const dirs = [
    ...machine.map((d) => ({ dir: path.normalize(expand(d)), scope: 'machine' })),
    ...user.map((d) => ({ dir: path.normalize(expand(d)), scope: 'user' })),
  ];
  const commands = ['node', 'npm', 'python', 'pip'].map((name) => {
    const hit = resolveCommand(name, dirs);
    if (!hit) return { name, found: false };
    const ours = managed.includes(norm(hit.dir));
    return { name, found: true, file: hit.file, scope: hit.scope, ours, owner: ours ? 'Hexaboa' : describe(hit.dir) };
  });
  return { integrated, commands, managed: managedEntries(), userPathCount: user.length };
}

function backup(rawUser) {
  try {
    fs.mkdirSync(configDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.writeFileSync(path.join(configDir, `path-backup-${stamp}.txt`), rawUser);
    const old = fs.readdirSync(configDir).filter((f) => f.startsWith('path-backup-')).sort();
    for (const f of old.slice(0, -10)) fs.rmSync(path.join(configDir, f), { force: true });
  } catch { /* la copia es una cortesía; no bloquea */ }
}

async function writeUserPath(transform) {
  const raw = await powershell();
  const before = split(raw.user);
  const after = transform(before, split(raw.machine));
  const value = after.join(';');
  if (value === before.join(';')) return;
  if (!value && before.length) throw new Error('Operación cancelada: dejaría el PATH vacío.');
  backup(raw.user);
  await powershell({ HEXABOA_ACTION: 'set', HEXABOA_NEW_PATH: value });
}

/** Antepone las carpetas de Hexaboa al PATH de usuario (gana a nvm/pyenv instalados por usuario). */
async function enable() {
  const managed = managedEntries();
  const managedNorm = managed.map(norm);
  await writeUserPath((user, machine) => {
    const rest = user.filter((e) => !managedNorm.includes(norm(e)));
    const out = [...managed, ...rest];
    const npmDir = npmGlobalDir();
    if (![...out, ...machine].some((e) => norm(e) === norm(npmDir))) out.push(npmDir);
    return out;
  });
  return status();
}

async function disable(entries = managedEntries()) {
  const managedNorm = entries.map(norm);
  await writeUserPath((user) => user.filter((e) => !managedNorm.includes(norm(e))));
  return status();
}

function openEnvEditor() {
  spawn('rundll32.exe', ['sysdm.cpl,EditEnvironmentVariables'], { detached: true, stdio: 'ignore' }).unref();
}

/** Abre PowerShell con versiones concretas al frente del PATH, sin tocar la versión global. */
function openTerminal({ versions = {}, cwd } = {}) {
  const prefix = [];
  for (const [rt, v] of Object.entries(versions)) {
    if (v && providers[rt]) prefix.push(...providers[rt].binDirs(paths.version(rt, v)));
  }
  const env = { ...process.env };
  const current = Object.keys(env).filter((k) => k.toLowerCase() === 'path').map((k) => {
    const val = env[k];
    delete env[k];
    return val;
  })[0] || '';
  env.Path = [...prefix, current].join(';');
  const dir = cwd && fs.existsSync(cwd) ? cwd : require('os').homedir();
  spawn('cmd.exe', ['/c', 'start "Hexaboa" powershell.exe -NoExit -NoLogo'], {
    cwd: dir, env, detached: true, stdio: 'ignore', windowsVerbatimArguments: true,
  }).unref();
}

module.exports = { status, enable, disable, openEnvEditor, openTerminal, managedEntries };
