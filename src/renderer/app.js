'use strict';
/* global api -- lo expone preload.js */
window.__errors = [];
window.addEventListener('error', (e) => window.__errors.push(e.message));
window.addEventListener('unhandledrejection', (e) => window.__errors.push(String(e.reason && e.reason.message || e.reason)));

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const RT = { node: { label: 'Node.js', short: 'JS' }, python: { label: 'Python', short: 'Py' } };
const RTS = Object.keys(RT);

const S = {
  view: 'home',
  state: null,
  avail: { node: null, python: null },
  availError: {},
  filter: { node: { q: '', mode: 'rec', pre: false }, python: { q: '', mode: 'rec', pre: false } },
  tasks: {},
  path: null,
  pathBusy: false,
  projects: null,
};

const ICON = {
  terminal: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M13 15h4"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
};

/* ------------------------------ utilidades ------------------------------ */

function cmp(a, b) {
  const p = (v) => {
    const [m, pre = ''] = [v.split('-')[0], v.split('-').slice(1).join('-')];
    return { n: m.split('.').map(Number), pre };
  };
  const x = p(a);
  const y = p(b);
  for (let i = 0; i < 4; i++) {
    const d = (x.n[i] || 0) - (y.n[i] || 0);
    if (d) return d;
  }
  if (x.pre && !y.pre) return -1;
  if (!x.pre && y.pre) return 1;
  return x.pre.localeCompare(y.pre, undefined, { numeric: true });
}
const fmtBytes = (b) => (b == null ? '' : b >= 1048576 ? `${(b / 1048576).toFixed(b >= 104857600 ? 0 : 1)} MB` : `${Math.round(b / 1024)} KB`);
const fmtDate = (d) => {
  if (!d) return '';
  const t = new Date(d);
  return isNaN(t) ? '' : t.toLocaleDateString('es', { year: 'numeric', month: 'short', day: 'numeric' });
};
const lineOf = (rt, v) => (rt === 'node' ? v.split('.')[0] : v.split('.').slice(0, 2).join('.'));
const isInstalled = (rt, v) => S.state.runtimes[rt].installed.some((i) => i.version === v);
const info = (rt, v) => (S.avail[rt] ? S.avail[rt].versions.find((x) => x.version === v) : null);

function toast(msg, kind = 'info', ms = 5000) {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), ms);
}

async function guard(fn) {
  try {
    return await fn();
  } catch (e) {
    toast(e.message || String(e), 'error', 8000);
    return undefined;
  }
}

/** Versión que se sugiere a quien no sabe cuál elegir. */
function recommended(rt) {
  const a = S.avail[rt];
  if (!a) return null;
  const stable = a.versions.filter((v) => !v.prerelease);
  if (rt === 'node') return stable.find((v) => v.lts) || stable[0] || null;
  return stable.find((v) => v.phase === 'bugfix') || stable[0] || null;
}

/** Parches más nuevos para las líneas que ya están instaladas. */
function updates(rt) {
  const a = S.avail[rt];
  if (!a) return [];
  const out = [];
  const lines = new Set();
  for (const i of S.state.runtimes[rt].installed) {
    const line = lineOf(rt, i.version);
    if (lines.has(line)) continue; // la lista viene de mayor a menor: basta con la más nueva de cada línea
    lines.add(line);
    const latest = a.versions.find((v) => !v.prerelease && v.line === line);
    if (latest && cmp(latest.version, i.version) > 0 && !isInstalled(rt, latest.version)) {
      out.push({ rt, from: i.version, to: latest.version });
    }
  }
  return out;
}

function visibleVersions(rt) {
  const a = S.avail[rt];
  if (!a) return [];
  const f = S.filter[rt];
  const q = f.q.trim().toLowerCase().replace(/^v/, '');
  let list = a.versions;
  if (q) {
    return list.filter((v) => (v.version.startsWith(q) || (v.lts || '').toLowerCase().includes(q)) && (f.pre || !v.prerelease || v.version === q));
  }
  if (!f.pre) list = list.filter((v) => !v.prerelease);
  if (f.mode === 'all') return list;
  const seen = new Set();
  const latest = [];
  for (const v of list) {
    if (v.prerelease || seen.has(v.line)) continue;
    seen.add(v.line);
    latest.push(v);
  }
  return latest.some((v) => v.eol === false) ? latest.filter((v) => v.eol === false) : latest.slice(0, 6);
}

/* ------------------------------ fragmentos ------------------------------ */

function badges(rt, v) {
  const out = [];
  if (!v) return '';
  if (v.prerelease) out.push('<span class="badge warn">Pre-release</span>');
  if (v.lts) out.push(`<span class="badge ok">LTS · ${esc(v.lts)}</span>`);
  if (rt === 'python' && v.phase === 'bugfix') out.push('<span class="badge ok">Soporte activo</span>');
  if (rt === 'python' && v.phase === 'security') out.push('<span class="badge">Solo parches de seguridad</span>');
  if (v.eol === true) out.push('<span class="badge bad">Sin soporte</span>');
  else if (rt === 'node' && !v.lts && !v.prerelease && v.eol === false) out.push('<span class="badge">Current</span>');
  if (v.security) out.push('<span class="badge warn">Parche de seguridad</span>');
  return out.join('');
}

const PHASE = { metadata: 'Preparando…', verify: 'Verificando integridad…', extract: 'Extrayendo archivos…', finalize: 'Finalizando…' };
function taskLabel(t) {
  if (t.phase !== 'download') return PHASE[t.phase] || '';
  const pct = t.total ? Math.floor((t.received / t.total) * 100) : 0;
  return `Descargando ${pct}% · ${fmtBytes(t.speed || 0)}/s`;
}
function taskHTML(t) {
  const dl = t.phase === 'download' && t.total;
  const pct = dl ? (t.received / t.total) * 100 : 0;
  return `<div class="task" data-task="${esc(t.key)}">
    <div class="bar ${dl ? '' : 'ind'}"><i style="${dl ? `width:${pct.toFixed(1)}%` : ''}"></i></div>
    <span class="task-label">${esc(taskLabel(t))}</span>
    <button class="btn ghost icon" title="Cancelar" data-act="cancel" data-rt="${t.runtime}" data-v="${esc(t.version)}">${ICON.x}</button>
  </div>`;
}
function patchTask(t) {
  for (const el of document.querySelectorAll(`[data-task="${CSS.escape(t.key)}"]`)) {
    const dl = t.phase === 'download' && t.total;
    const bar = $('.bar', el);
    bar.classList.toggle('ind', !dl);
    $('i', bar).style.width = dl ? `${((t.received / t.total) * 100).toFixed(1)}%` : '';
    $('.task-label', el).textContent = taskLabel(t);
  }
}

function installButton(rt, version, label = 'Instalar', primary = false) {
  const t = S.tasks[`${rt}@${version}`];
  if (t) return taskHTML(t);
  if (isInstalled(rt, version)) return '<span class="installed-mark">✓ Instalada</span>';
  return `<button class="btn ${primary ? 'primary' : ''}" data-act="install" data-rt="${rt}" data-v="${esc(version)}">${esc(label)}</button>`;
}

/* -------------------------------- vistas -------------------------------- */

function pathBanner() {
  const p = S.path;
  if (!p) return '';
  const anyInstalled = RTS.some((rt) => S.state.runtimes[rt].installed.length);
  if (!p.integrated) {
    if (!anyInstalled) return '';
    return `<div class="banner info"><div class="txt"><b>Falta un paso: conectar Hexaboa con Windows</b>
      Actívalo para que <code>node</code> y <code>python</code> usen en cualquier terminal la versión que elijas aquí.</div>
      <button class="btn primary" data-act="path-enable" ${S.pathBusy ? 'disabled' : ''}>Activar integración</button></div>`;
  }
  const shadowed = p.commands.filter((c) => {
    const rt = c.name === 'node' ? 'node' : c.name === 'python' ? 'python' : null;
    return rt && S.state.runtimes[rt].current && c.found && !c.ours;
  });
  if (!shadowed.length) return '';
  return `<div class="banner warn"><div class="txt"><b>Otra instalación tiene prioridad sobre Hexaboa</b>
    ${shadowed.map((c) => `<code>${c.name}</code> se resuelve desde ${esc(c.owner)}`).join(' · ')}. Revisa el detalle en Sistema.</div>
    <button class="btn" data-nav="system">Ver detalle</button></div>`;
}

function viewHome() {
  const cards = RTS.map((rt) => {
    const r = S.state.runtimes[rt];
    const rec = recommended(rt);
    const cur = r.current;
    const curInfo = cur ? info(rt, cur) : null;
    let body;
    if (!r.installed.length) {
      body = `<div class="ver none">Aún no tienes ninguna versión</div>
        <div class="row">${rec
    ? installButton(rt, rec.version, `Instalar ${rec.version} (recomendada)`, true)
    : `<span class="meta">${S.availError[rt] ? 'Sin conexión para consultar versiones' : 'Consultando versiones…'}</span>`}
        <button class="btn ghost" data-nav="${rt}">Elegir otra…</button></div>`;
    } else {
      body = `<div><div class="ver ${cur ? '' : 'none'}">${cur ? esc(cur) : 'Sin versión global'}</div>
        <div class="row" style="margin-top:6px">${cur ? '<span class="badge accent">Global</span>' : ''}${badges(rt, curInfo)}</div></div>
        <div class="row">
          <select data-change="set-global" data-rt="${rt}" title="Cambiar la versión global">
            ${cur ? '' : '<option value="" selected disabled>Elegir versión global…</option>'}
            ${r.installed.map((i) => `<option value="${esc(i.version)}" ${i.version === cur ? 'selected' : ''}>${esc(i.version)}</option>`).join('')}
          </select>
          <button class="btn" data-nav="${rt}">Administrar versiones</button>
          ${cur ? `<button class="btn ghost icon" title="Abrir terminal con esta versión" data-act="terminal" data-rt="${rt}" data-v="${esc(cur)}">${ICON.terminal}</button>` : ''}
        </div>`;
    }
    return `<div class="card rt-card"><div class="top"><div class="rt-logo ${rt}">${RT[rt].short}</div>
      <div><div class="name">${RT[rt].label}</div><div class="meta" style="color:var(--muted);font-size:12.5px">${r.installed.length} ${r.installed.length === 1 ? 'versión instalada' : 'versiones instaladas'}</div></div></div>${body}</div>`;
  }).join('');

  const running = Object.values(S.tasks);
  const ups = RTS.flatMap(updates);
  return `<div class="page-head"><h1>Inicio</h1></div>
    <p class="sub">Elige qué versión de Node.js y Python usa tu equipo. El cambio es inmediato y no requiere permisos de administrador.</p>
    ${pathBanner()}
    <div class="grid-2">${cards}</div>
    ${running.length ? `<h2>En curso</h2><div class="card list">${running.map((t) => `<div class="item"><span class="v">${RT[t.runtime].label} ${esc(t.version)}</span><div class="actions">${taskHTML(t)}</div></div>`).join('')}</div>` : ''}
    ${ups.length ? `<h2>Actualizaciones disponibles</h2><div class="card list">${ups.map((u) => `<div class="item">
        <span class="v">${RT[u.rt].label} ${esc(u.to)}</span><span class="meta">Tienes ${esc(u.from)}</span>
        <div class="actions">${installButton(u.rt, u.to, 'Instalar')}</div></div>`).join('')}</div>` : ''}`;
}

function installedList(rt) {
  const r = S.state.runtimes[rt];
  const pending = Object.values(S.tasks).filter((t) => t.runtime === rt);
  if (!r.installed.length && !pending.length) {
    const rec = recommended(rt);
    return `<div class="card empty"><b>Todavía no hay versiones de ${RT[rt].label}</b>
      ${rec ? `Empieza con la recomendada o elige cualquiera de la lista de abajo.<div style="margin-top:12px">${installButton(rt, rec.version, `Instalar ${rec.version}`, true)}</div>` : 'Elige una de la lista de abajo.'}</div>`;
  }
  const ups = updates(rt);
  const rows = pending.map((t) => `<div class="item"><span class="v">${esc(t.version)}</span><div class="tags"><span class="badge">Instalando</span></div><div class="actions">${taskHTML(t)}</div></div>`);
  for (const i of r.installed) {
    const cur = i.version === r.current;
    const up = ups.find((u) => u.from === i.version);
    rows.push(`<div class="item ${cur ? 'current' : ''}">
      <span class="v">${esc(i.version)}</span>
      <div class="tags">${cur ? '<span class="badge accent">Global</span>' : ''}${badges(rt, info(rt, i.version))}
        ${up && !S.tasks[`${rt}@${up.to}`] ? `<button class="btn ghost" data-act="install" data-rt="${rt}" data-v="${esc(up.to)}" title="Instala la versión más reciente de esta línea">↑ ${esc(up.to)} disponible</button>` : ''}
        <span class="meta">${esc(fmtBytes(i.sizeBytes))}</span></div>
      <div class="actions">
        ${cur ? '' : `<button class="btn primary" data-act="set-global" data-rt="${rt}" data-v="${esc(i.version)}">Usar como global</button>`}
        <button class="btn ghost icon" title="Abrir terminal con esta versión (sin cambiar la global)" data-act="terminal" data-rt="${rt}" data-v="${esc(i.version)}">${ICON.terminal}</button>
        <button class="btn ghost icon" title="Abrir carpeta" data-act="folder" data-rt="${rt}" data-v="${esc(i.version)}">${ICON.folder}</button>
        <button class="btn ghost icon danger" title="Desinstalar" data-act="uninstall" data-rt="${rt}" data-v="${esc(i.version)}">${ICON.trash}</button>
      </div></div>`);
  }
  return `<div class="card list">${rows.join('')}</div>`;
}

function availableList(rt) {
  const a = S.avail[rt];
  if (!a) {
    return S.availError[rt]
      ? `<div class="card empty"><b>No se pudo consultar la lista de versiones</b>${esc(S.availError[rt])}<div style="margin-top:12px"><button class="btn" data-act="reload" data-rt="${rt}">Reintentar</button></div></div>`
      : '<div class="card empty">Consultando versiones disponibles…</div>';
  }
  const all = visibleVersions(rt);
  const MAX = 200;
  const list = all.slice(0, MAX);
  if (!list.length) return '<div class="card empty"><b>Sin resultados</b>Prueba con otro número de versión, por ejemplo «20» o «3.12».</div>';
  return `<div class="card list">${list.map((v) => `<div class="item">
      <span class="v">${esc(v.version)}</span>
      <div class="tags">${badges(rt, v)}</div>
      ${rt === 'node' && v.npm ? `<span class="npm">npm ${esc(v.npm)}</span>` : ''}
      <span class="date">${esc(fmtDate(v.date))}</span>
      <div class="actions">${installButton(rt, v.version)}</div></div>`).join('')}</div>
    ${all.length > MAX ? `<p class="sub">Mostrando ${MAX} de ${all.length}. Usa el buscador para acotar.</p>` : ''}`;
}

function viewRuntime(rt) {
  const f = S.filter[rt];
  const a = S.avail[rt];
  return `<div class="page-head"><div class="rt-logo ${rt}">${RT[rt].short}</div><h1>${RT[rt].label}</h1><span class="spacer"></span>
      <button class="btn" data-act="reload" data-rt="${rt}">${ICON.refresh} Actualizar lista</button></div>
    ${a && a.stale ? '<div class="banner warn"><div class="txt"><b>Sin conexión</b>Se muestra la última lista guardada; puede faltar alguna versión reciente.</div></div>' : ''}
    <h2>Instaladas</h2>${installedList(rt)}
    <h2>Disponibles para instalar</h2>
    <div class="toolbar">
      <input type="search" id="q-${rt}" data-input="search" data-rt="${rt}" placeholder="Buscar versión (ej. ${rt === 'node' ? '22 o 20.18' : '3.12'})" value="${esc(f.q)}">
      <div class="seg"><button class="${f.mode === 'rec' ? 'on' : ''}" data-act="mode" data-rt="${rt}" data-mode="rec">Recomendadas</button><button class="${f.mode === 'all' ? 'on' : ''}" data-act="mode" data-rt="${rt}" data-mode="all">Todas</button></div>
      <label class="check"><input type="checkbox" data-change="pre" data-rt="${rt}" ${f.pre ? 'checked' : ''}> Incluir pre-releases</label>
    </div>
    <div id="avail-${rt}">${availableList(rt)}</div>`;
}

function viewProjects() {
  const head = `<div class="page-head"><h1>Proyectos</h1><span class="spacer"></span>
      <button class="btn primary" data-act="proj-add">${ICON.plus} Agregar carpeta</button></div>
    <p class="sub">Hexaboa lee <code>.nvmrc</code>, <code>.node-version</code>, <code>package.json</code>, <code>.python-version</code> y <code>pyproject.toml</code> para saber qué versión pide cada proyecto y abrirte una terminal ya preparada, sin cambiar tu versión global.</p>`;
  if (!S.projects) return `${head}<div class="card empty" style="margin-top:20px">Analizando proyectos…</div>`;
  if (!S.projects.length) {
    return `${head}<div class="card empty" style="margin-top:20px"><b>Aún no has agregado proyectos</b>Agrega la carpeta de un proyecto para ver qué versiones necesita.</div>`;
  }
  return `${head}<div style="margin-top:20px">${S.projects.map((p) => {
    const rts = Object.entries(p.runtimes);
    const versions = {};
    for (const [rt, r] of rts) if (r.installed) versions[rt] = r.installed;
    const reqs = !p.exists ? '<div class="req"><span class="badge bad">La carpeta ya no existe</span></div>'
      : !rts.length ? '<div class="req meta" style="color:var(--muted)">No se detectaron archivos de Node.js ni de Python en esta carpeta.</div>'
        : rts.map(([rt, r]) => `<div class="req"><span class="rt">${RT[rt].label}</span>
            ${r.spec ? `<span>pide <code>${esc(r.spec)}</code></span>` : '<span>sin versión fijada</span>'}<span class="meta" style="color:var(--muted)">${esc(r.source)}</span>
            ${r.installed ? `<span class="badge ok">${r.spec ? 'Usará' : 'Global:'} ${esc(r.installed)}</span>`
    : r.suggest ? `<span class="badge warn">No instalada</span>${installButton(rt, r.suggest, `Instalar ${r.suggest}`)}`
      : `<span class="badge warn">${r.spec ? 'Ninguna versión instalada coincide' : 'Sin versión global'}</span>`}</div>`).join('');
    return `<div class="card proj"><div class="head"><span class="name">${esc(p.name)}</span><span class="path selectable">${esc(p.path)}</span>
        ${p.exists ? `<button class="btn" data-act="proj-term" data-path="${esc(p.path)}" data-versions="${esc(JSON.stringify(versions))}">${ICON.terminal} Abrir terminal</button>
        <button class="btn ghost icon" title="Abrir carpeta" data-act="proj-open" data-path="${esc(p.path)}">${ICON.folder}</button>` : ''}
        <button class="btn ghost icon danger" title="Quitar de la lista" data-act="proj-remove" data-path="${esc(p.path)}">${ICON.x}</button></div>${reqs}</div>`;
  }).join('')}</div>`;
}

function viewSystem() {
  const p = S.path;
  const st = S.state;
  let pathCard;
  if (!p) pathCard = '<div class="card pad">Comprobando la configuración de Windows…</div>';
  else {
    const machineShadow = p.integrated && p.commands.some((c) => c.found && !c.ours && c.scope === 'machine' && ['node', 'python'].includes(c.name) && st.runtimes[c.name].current);
    pathCard = `<div class="card pad stack">
      <div class="setting"><div class="txt"><b>${p.integrated ? 'Integración activa' : 'Integración desactivada'}</b>
        <div class="sub">${p.integrated
    ? 'Las terminales nuevas usan las versiones globales elegidas en Hexaboa.'
    : 'Agrega Hexaboa al PATH de tu usuario para que los comandos <code>node</code>, <code>npm</code>, <code>python</code> y <code>pip</code> usen la versión global. No requiere administrador y se guarda una copia del PATH anterior.'}</div></div>
        <span class="badge ${p.integrated ? 'ok' : 'warn'}">${p.integrated ? 'Activa' : 'Inactiva'}</span>
        <button class="btn ${p.integrated ? '' : 'primary'}" data-act="${p.integrated ? 'path-disable' : 'path-enable'}" ${S.pathBusy ? 'disabled' : ''}>${p.integrated ? 'Desactivar' : 'Activar integración'}</button></div>
      <div><div class="sub" style="margin-bottom:8px">Qué se ejecuta hoy al escribir cada comando en una terminal nueva:</div>
      <div class="kv">${p.commands.map((c) => `<code>${c.name}</code>
        <span class="path mono selectable" title="${esc(c.file || '')}">${c.found ? esc(c.file) : 'No se encuentra en el PATH'}</span>
        <span class="badge ${!c.found ? '' : c.ours ? 'ok' : 'warn'}">${c.found ? esc(c.owner) : '—'}</span>`).join('')}</div></div>
      ${machineShadow ? `<div class="banner warn" style="margin-top:0"><div class="txt"><b>Una instalación de todo el sistema tiene prioridad</b>
        Windows busca primero en el PATH del sistema. Quita esa entrada (o desinstala ese programa) para que mande Hexaboa.</div>
        <button class="btn" data-act="env-editor">Abrir variables de entorno</button></div>` : ''}
      <div class="sub">Los cambios de PATH solo se ven en terminales abiertas después del cambio. Cambiar de versión global no necesita reabrir nada.</div>
    </div>`;
  }
  return `<div class="page-head"><h1>Sistema</h1><span class="spacer"></span><button class="btn" data-act="path-refresh">${ICON.refresh} Volver a comprobar</button></div>
    <h2>Conexión con Windows (PATH)</h2>${pathCard}
    <h2>Preferencias</h2>
    <div class="card pad stack">
      <div class="setting"><div class="txt"><b>Carpeta de versiones</b><div class="path mono selectable">${esc(st.home)}</div></div>
        <button class="btn" data-act="home-open">Abrir</button><button class="btn" data-act="home-change">Cambiar…</button></div>
      <div class="setting"><div class="txt"><b>Apariencia</b></div>
        <div class="seg">${[['system', 'Sistema'], ['light', 'Claro'], ['dark', 'Oscuro']].map(([k, l]) => `<button class="${st.config.theme === k ? 'on' : ''}" data-act="theme" data-theme="${k}">${l}</button>`).join('')}</div></div>
      <div class="setting"><div class="txt"><b>Servidor de descargas de Node.js</b><div class="sub">Útil si tu red usa un mirror interno. Déjalo vacío para usar nodejs.org.</div></div>
        <input type="text" id="mirror" value="${esc(st.config.nodeMirror)}" style="width:280px"><button class="btn" data-act="mirror-save">Guardar</button></div>
    </div>
    <p class="sub" style="margin-top:18px">Hexaboa ${esc(st.appVersion)} · Windows ${esc(st.arch)} · Node.js se descarga de nodejs.org y Python del paquete oficial de python.org en NuGet; cada descarga se verifica con su hash antes de instalarse.</p>`;
}

const VIEWS = { home: viewHome, node: () => viewRuntime('node'), python: () => viewRuntime('python'), projects: viewProjects, system: viewSystem };

function render() {
  if (!S.state) return;
  const main = $('#main');
  const active = document.activeElement;
  const focusId = active && active.id;
  const caret = focusId && active.selectionStart;
  const scroll = main.scrollTop;
  main.innerHTML = VIEWS[S.view]();
  main.scrollTop = scroll;
  if (focusId) {
    const el = document.getElementById(focusId);
    if (el) {
      el.focus();
      if (caret != null && el.setSelectionRange) el.setSelectionRange(caret, caret);
    }
  }
  for (const b of document.querySelectorAll('#nav button')) b.classList.toggle('active', b.dataset.nav === S.view);
  for (const rt of RTS) $(`#count-${rt}`).textContent = S.state.runtimes[rt].installed.length || '';
  const warn = S.path && RTS.some((rt) => S.state.runtimes[rt].installed.length)
    && (!S.path.integrated || S.path.commands.some((c) => RTS.includes(c.name) && S.state.runtimes[c.name].current && c.found && !c.ours));
  $('#dot-system').hidden = !warn;
  $('#side-foot').innerHTML = RTS.map((rt) => `<div>${RT[rt].label}: <b>${esc(S.state.runtimes[rt].current || '—')}</b></div>`).join('');
}

/* ------------------------------- acciones ------------------------------- */

async function refresh() {
  S.state = await api.state();
  S.tasks = {};
  for (const t of S.state.tasks) S.tasks[t.key] = t;
}
async function loadAvail(rt, force = false) {
  try {
    S.avail[rt] = await api.available(rt, force);
    delete S.availError[rt];
  } catch (e) {
    S.availError[rt] = e.message;
  }
  render();
}
async function loadPath() {
  try {
    S.path = await api.pathStatus();
  } catch (e) {
    toast(e.message, 'error');
  }
  render();
}
async function loadProjects() {
  S.projects = await guard(() => api.projectsScan()) || [];
  render();
}

function go(view) {
  S.view = view;
  $('#main').scrollTop = 0;
  render();
  if (view === 'projects') loadProjects();
  if (view === 'system') loadPath();
}
window.__go = go;

const ACTIONS = {
  install: ({ rt, v }) => guard(() => api.install(rt, v)),
  cancel: ({ rt, v }) => guard(() => api.cancel(rt, v)),
  'set-global': async ({ rt, v }) => {
    const s = await guard(() => api.setGlobal(rt, v));
    if (!s) return;
    S.state = { ...s, tasks: S.state.tasks };
    render();
    toast(`${RT[rt].label} ${v} es ahora la versión global.${S.path && !S.path.integrated ? ' Activa la integración con Windows para usarla en tus terminales.' : ''}`, 'ok');
    loadPath();
  },
  uninstall: async ({ rt, v }) => {
    const s = await guard(() => api.uninstall(rt, v));
    if (!s) return;
    S.state = { ...s, tasks: S.state.tasks };
    render();
    toast(`${RT[rt].label} ${v} se desinstaló.`, 'ok');
  },
  terminal: ({ rt, v }) => guard(() => api.openTerminal({ versions: { [rt]: v } })),
  folder: ({ rt, v }) => guard(() => api.openFolder(rt, v)),
  reload: ({ rt }) => {
    S.avail[rt] = null;
    delete S.availError[rt];
    render();
    loadAvail(rt, true);
  },
  mode: ({ rt, mode }) => {
    S.filter[rt].mode = mode;
    render();
  },
  'path-enable': () => togglePath(true),
  'path-disable': () => togglePath(false),
  'path-refresh': () => loadPath(),
  'env-editor': () => guard(() => api.openEnvEditor()),
  'home-open': () => guard(() => api.openFolder()),
  'home-change': async () => {
    const s = await guard(() => api.chooseHome());
    if (!s) return;
    S.state = s;
    toast('Carpeta cambiada. Las versiones ya instaladas siguen en la carpeta anterior; puedes moverlas a mano o reinstalarlas.', 'info', 9000);
    loadPath();
  },
  theme: async ({ theme }) => {
    const s = await guard(() => api.setConfig({ theme }));
    if (s) { S.state = { ...s, tasks: S.state.tasks }; render(); }
  },
  'mirror-save': async () => {
    const s = await guard(() => api.setConfig({ nodeMirror: $('#mirror').value }));
    if (!s) return;
    S.state = { ...s, tasks: S.state.tasks };
    toast('Servidor de descargas guardado.', 'ok');
    S.avail.node = null;
    render();
    loadAvail('node', true);
  },
  'proj-add': async () => {
    const list = await guard(() => api.projectsAdd());
    if (list) { S.projects = list; render(); }
  },
  'proj-remove': async ({ path }) => {
    const list = await guard(() => api.projectsRemove(path));
    if (list) { S.projects = list; render(); }
  },
  'proj-open': ({ path }) => guard(() => api.openPath(path)),
  'proj-term': ({ path, versions }) => guard(() => api.openTerminal({ versions: JSON.parse(versions || '{}'), cwd: path })),
};

async function togglePath(on) {
  S.pathBusy = true;
  render();
  const r = await guard(() => (on ? api.pathEnable() : api.pathDisable()));
  S.pathBusy = false;
  if (r) {
    S.path = r;
    toast(on ? 'Integración activada. Abre una terminal nueva para usar tus versiones.' : 'Integración desactivada. Tu PATH quedó como estaba antes de Hexaboa.', 'ok', 7000);
  }
  render();
}

document.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-nav]');
  if (nav) return go(nav.dataset.nav);
  const el = e.target.closest('[data-act]');
  if (el && ACTIONS[el.dataset.act]) ACTIONS[el.dataset.act](el.dataset);
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (!el) return;
  if (el.dataset.change === 'set-global' && el.value) ACTIONS['set-global']({ rt: el.dataset.rt, v: el.value });
  if (el.dataset.change === 'pre') {
    const f = S.filter[el.dataset.rt];
    f.pre = el.checked;
    if (f.pre) f.mode = 'all';
    render();
  }
});
document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-input="search"]');
  if (!el) return;
  S.filter[el.dataset.rt].q = el.value;
  $(`#avail-${el.dataset.rt}`).innerHTML = availableList(el.dataset.rt);
});

api.onTask(async (t) => {
  if (['done', 'error', 'cancelled'].includes(t.phase)) {
    delete S.tasks[t.key];
    const name = `${RT[t.runtime].label} ${t.version}`;
    if (t.phase === 'done') toast(`${name} instalada${t.result && t.result.becameGlobal ? ' y definida como versión global' : ''}.`, 'ok');
    else if (t.phase === 'error') toast(`No se pudo instalar ${name}: ${t.error}`, 'error', 10000);
    else toast(`Instalación de ${name} cancelada.`, 'info');
    await refresh();
    render();
    if (t.phase === 'done') {
      loadPath();
      if (S.view === 'projects') loadProjects();
    }
    return;
  }
  const prev = S.tasks[t.key];
  S.tasks[t.key] = t;
  if (!prev || prev.phase !== t.phase) render();
  else patchTask(t);
});

// Al volver a la ventana se relee el disco, por si algo cambió fuera de la app.
window.addEventListener('focus', async () => {
  if (!S.state) return;
  await refresh();
  render();
});

(async () => {
  await refresh();
  render();
  loadPath();
  for (const rt of RTS) loadAvail(rt);
})();
