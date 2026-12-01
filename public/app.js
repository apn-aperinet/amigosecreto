/* ── app.js ── home page (groups list) ── */
const API = '';

// ── auth helpers ──────────────────────────────────────────────────────────────
function getToken() { return localStorage.getItem('as_token'); }

async function apiFetch(path, opts = {}) {
  const token = getToken();
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch(API + path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

function requireAuth() {
  if (!getToken()) {
    document.getElementById('landingSection').hidden = false;
    document.getElementById('appSection').hidden = true;
    return false;
  }
  document.getElementById('landingSection').hidden = true;
  document.getElementById('appSection').hidden = false;
  return true;
}

// ── toast ─────────────────────────────────────────────────────────────────────
function toast(msg, type = 'info') {
  const container = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = 'toast toast-' + type;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.classList.add('toast-visible'), 10);
  setTimeout(() => { el.classList.remove('toast-visible'); setTimeout(() => el.remove(), 300); }, 3500);
}

// ── format currency ───────────────────────────────────────────────────────────
function fmtBRL(val) {
  return Number(val).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ── status badge ──────────────────────────────────────────────────────────────
const STATUS_LABEL = { aguardando: 'Aguardando', sorteado: 'Sorteado', cancelado: 'Cancelado' };
const STATUS_CLASS = { aguardando: 'badge-waiting', sorteado: 'badge-done', cancelado: 'badge-cancelled' };

// ── load user info ────────────────────────────────────────────────────────────
let currentUser = null;

async function loadUser() {
  const { ok, data } = await apiFetch('/api/auth/me');
  if (!ok) { localStorage.removeItem('as_token'); location.href = '/login.html'; return; }
  currentUser = data;
  const initials = (data.display_name || data.email).split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();
  document.getElementById('userInitials').textContent = initials;
  document.getElementById('dropdownName').textContent = data.display_name || '';
  document.getElementById('dropdownEmail').textContent = data.email;
  if (data.avatar_url) {
    const btn = document.getElementById('avatarBtn');
    btn.style.backgroundImage = `url(${data.avatar_url})`;
    btn.style.backgroundSize = 'cover';
    document.getElementById('userInitials').style.opacity = '0';
  }
}

// ── user dropdown ─────────────────────────────────────────────────────────────
document.getElementById('avatarBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const dd = document.getElementById('userDropdown');
  dd.hidden = !dd.hidden;
});
document.addEventListener('click', () => { document.getElementById('userDropdown').hidden = true; });

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await apiFetch('/api/auth/logout', { method: 'POST' });
  localStorage.removeItem('as_token');
  location.href = '/login.html';
});

// ── render groups ─────────────────────────────────────────────────────────────
function renderGroups(groups) {
  const grid = document.getElementById('groupsGrid');
  const empty = document.getElementById('groupsEmpty');
  document.getElementById('groupsLoading').hidden = true;

  if (!groups.length) { empty.hidden = false; return; }
  empty.hidden = true;

  grid.innerHTML = groups.map(g => {
    const minMax = (g.min_value > 0 || g.max_value > 0)
      ? `${fmtBRL(g.min_value)} – ${fmtBRL(g.max_value)}`
      : 'Valor livre';
    const drawInfo = g.draw_at
      ? `Sorteio: ${fmtDate(g.draw_at)}`
      : (g.drawn_at ? `Sorteado em ${fmtDate(g.drawn_at)}` : 'Sorteio manual');
    return `
    <div class="group-card" role="link" tabindex="0" onclick="location.href='/group.html?id=${g.id}'" onkeydown="if(event.key==='Enter')location.href='/group.html?id=${g.id}'">
      <div class="group-card-header">
        <div class="group-card-name">${escHtml(g.name)}</div>
        <span class="badge ${STATUS_CLASS[g.status] || ''}">${STATUS_LABEL[g.status] || g.status}</span>
      </div>
      <div class="group-card-meta">
        <span>🎁 ${minMax}</span>
        <span>🕐 ${drawInfo}</span>
      </div>
    </div>`;
  }).join('');
}

function escHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

async function loadGroups() {
  const { ok, data } = await apiFetch('/api/groups');
  if (ok) renderGroups(data);
}

// ── open modals ───────────────────────────────────────────────────────────────
function openModal(id) { document.getElementById(id).hidden = false; }
function closeModal(id) { document.getElementById(id).hidden = true; }

document.getElementById('btnCreateGroup').addEventListener('click', () => openModal('modalCreate'));
document.getElementById('btnCreateGroupEmpty')?.addEventListener('click', () => openModal('modalCreate'));
document.getElementById('closeCreate').addEventListener('click', () => closeModal('modalCreate'));
document.getElementById('btnJoinGroup').addEventListener('click', () => openModal('modalJoin'));
document.getElementById('closeJoin').addEventListener('click', () => { closeModal('modalJoin'); clearJoinState(); });

document.querySelectorAll('.modal-overlay').forEach(overlay => {
  overlay.addEventListener('click', (e) => { if (e.target === overlay) { overlay.hidden = true; clearJoinState(); } });
});

// ── create group ──────────────────────────────────────────────────────────────
document.getElementById('createGroupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('createError');
  errEl.hidden = true;
  const btn = document.getElementById('createBtn');
  btn.disabled = true; btn.textContent = 'Criando…';

  const minVal = parseFloat(document.getElementById('gMinVal').value) || 0;
  const maxVal = parseFloat(document.getElementById('gMaxVal').value) || 0;
  const drawAt = document.getElementById('gDrawAt').value;

  const { ok, data } = await apiFetch('/api/groups', {
    method: 'POST',
    body: JSON.stringify({
      name: document.getElementById('gName').value.trim(),
      minValue: minVal,
      maxValue: maxVal,
      drawAt: drawAt || null,
    }),
  });

  if (ok) {
    location.href = '/group.html?id=' + data.id;
  } else {
    errEl.textContent = data.error || 'Falha ao criar grupo.';
    errEl.hidden = false;
    btn.disabled = false; btn.textContent = 'Criar grupo';
  }
});

// ── join group by code ────────────────────────────────────────────────────────
let joinGroupData = null;
let joinDebounce = null;

document.getElementById('joinCode').addEventListener('input', (e) => {
  const code = e.target.value.trim().toUpperCase();
  clearTimeout(joinDebounce);
  document.getElementById('joinGroupPreview').hidden = true;
  document.getElementById('joinError').hidden = true;
  joinGroupData = null;
  if (code.length < 4) return;
  joinDebounce = setTimeout(() => lookupCode(code), 500);
});

async function lookupCode(code) {
  const { ok, data } = await apiFetch('/api/groups/join/' + encodeURIComponent(code));
  if (ok) {
    joinGroupData = data;
    document.getElementById('joinGroupName').textContent = data.name;
    const minMax = (data.min_value > 0 || data.max_value > 0)
      ? `Valor: ${fmtBRL(data.min_value)} – ${fmtBRL(data.max_value)}`
      : 'Valor livre';
    document.getElementById('joinGroupMeta').textContent = minMax;
    document.getElementById('joinGroupPreview').hidden = false;
  }
}

function clearJoinState() {
  joinGroupData = null;
  document.getElementById('joinCode').value = '';
  document.getElementById('joinGroupPreview').hidden = true;
  document.getElementById('joinError').hidden = true;
}

document.getElementById('joinConfirmBtn').addEventListener('click', async () => {
  const code = document.getElementById('joinCode').value.trim().toUpperCase();
  if (!code) return;
  document.getElementById('joinError').hidden = true;
  const { ok, data } = await apiFetch('/api/groups/join/' + encodeURIComponent(code), { method: 'POST' });
  if (ok) {
    location.href = '/group.html?id=' + (data.groupId || data.group_id);
  } else {
    document.getElementById('joinError').textContent = data.error || 'Código inválido.';
    document.getElementById('joinError').hidden = false;
  }
});

// ── init ──────────────────────────────────────────────────────────────────────
(async () => {
  if (!requireAuth()) return;
  await Promise.all([loadUser(), loadGroups()]);
})();
