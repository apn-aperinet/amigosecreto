/* ── group.js ── single group page ── */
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

function getGroupId() { return new URLSearchParams(location.search).get('id'); }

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

function escHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function fmtBRL(val) {
  return Number(val).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ── state ─────────────────────────────────────────────────────────────────────
let currentUser = null;
let group = null;

// ── user dropdown ─────────────────────────────────────────────────────────────
document.getElementById('avatarBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const dd = document.getElementById('userDropdown');
  dd.hidden = !dd.hidden;
});
document.addEventListener('click', () => { const dd = document.getElementById('userDropdown'); if (dd) dd.hidden = true; });

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await apiFetch('/api/auth/logout', { method: 'POST' });
  localStorage.removeItem('as_token');
  location.href = '/login.html';
});

// ── load user ─────────────────────────────────────────────────────────────────
async function loadUser() {
  const { ok, data } = await apiFetch('/api/auth/me');
  if (!ok) {
    const groupId = getGroupId();
    const code = new URLSearchParams(location.search).get('code');
    const nextParam = groupId
      ? `/group.html?id=${groupId}`
      : (code ? `/group.html?code=${code}` : '/');
    location.href = '/login.html?next=' + encodeURIComponent(nextParam);
    return false;
  }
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
  return true;
}

// ── render group ──────────────────────────────────────────────────────────────
const STATUS_LABEL = { aguardando: 'Aguardando', sorteado: 'Sorteado', cancelado: 'Cancelado' };
const STATUS_CLASS = { aguardando: 'badge-waiting', sorteado: 'badge-done', cancelado: 'badge-cancelled' };

function renderGroup(g) {
  group = g;
  document.title = g.name + ' — Amigo Secreto';
  document.getElementById('heroName').textContent = g.name;
  document.getElementById('heroBadge').className = 'badge ' + (STATUS_CLASS[g.status] || '');
  document.getElementById('heroBadge').textContent = STATUS_LABEL[g.status] || g.status;

  const parts = [];
  if (g.min_value > 0 || g.max_value > 0) parts.push(`Presente: ${fmtBRL(g.min_value)} – ${fmtBRL(g.max_value)}`);
  if (g.draw_at && !g.drawn_at) parts.push(`Sorteio automático: ${fmtDate(g.draw_at)}`);
  if (g.drawn_at) parts.push(`Sorteado em ${fmtDate(g.drawn_at)}`);
  document.getElementById('heroMeta').textContent = parts.join('  ·  ');

  // invite link
  const inviteUrl = `${location.origin}/group.html?code=${g.invite_code}`;
  document.getElementById('inviteLinkInput').value = inviteUrl;

  // scheduled draw info
  if (g.draw_at && !g.drawn_at) {
    document.getElementById('scheduledText').textContent = `Sorteio agendado para ${fmtDate(g.draw_at)}`;
    document.getElementById('scheduledInfo').hidden = false;
  }

  const isMember = g.members && g.members.some(m => m.user_id === currentUser.id);
  const isOwner  = g.created_by === currentUser.id;

  // join banner
  if (!isMember) {
    document.getElementById('joinBanner').hidden = false;
    document.getElementById('inviteSection').hidden = true;
    document.getElementById('hintSection').hidden = true;
  }

  // members list
  renderMembers(g.members || [], isOwner);

  // hint
  if (isMember) {
    const me = g.members.find(m => m.user_id === currentUser.id);
    if (me) document.getElementById('hintTextarea').value = me.gift_hint || '';
    if (g.status === 'sorteado') {
      document.getElementById('hintSection').hidden = true;
    }
  }

  // action buttons
  if (isOwner && g.status === 'aguardando' && isMember) {
    document.getElementById('drawBtn').hidden = false;
  }
  if (g.status === 'sorteado' && isMember) {
    document.getElementById('revealBtn').hidden = false;
  }
  if (isOwner) {
    document.getElementById('deleteGroupBtn').hidden = false;
  }
}

function renderMembers(members, isOwner) {
  const list = document.getElementById('membersList');
  document.getElementById('memberCountLabel').textContent = members.length;
  if (!members.length) {
    list.innerHTML = '<p style="font-size:.88rem;color:var(--text-muted);text-align:center;margin:.5rem 0">Nenhum participante ainda</p>';
    return;
  }
  list.innerHTML = members.map(m => {
    const initials = (m.display_name || m.email).split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();
    const isMe = m.user_id === currentUser.id;
    const hintHtml = m.gift_hint
      ? `<div class="member-hint">💡 ${escHtml(m.gift_hint)}</div>`
      : '';
    const avatarHtml = m.avatar_url
      ? `<img src="${escHtml(m.avatar_url)}" class="member-avatar-img" alt="${escHtml(initials)}" width="36" height="36"/>`
      : `<div class="member-avatar-fallback">${escHtml(initials)}</div>`;
    return `
      <div class="member-row">
        <div class="member-avatar">${avatarHtml}</div>
        <div class="member-info">
          <div class="member-name">${escHtml(m.display_name || m.email)}${isMe ? ' <span class="badge badge-you">você</span>' : ''}</div>
          ${hintHtml}
        </div>
      </div>`;
  }).join('');
}

// ── join from banner ──────────────────────────────────────────────────────────
document.getElementById('joinFromBannerBtn').addEventListener('click', async () => {
  const code = group?.invite_code;
  if (!code) return;
  const { ok, data } = await apiFetch('/api/groups/join/' + encodeURIComponent(code), { method: 'POST' });
  if (ok) {
    toast('Você entrou no grupo!', 'success');
    location.reload();
  } else {
    toast(data.error || 'Falha ao entrar no grupo.', 'error');
  }
});

// ── copy invite link ──────────────────────────────────────────────────────────
document.getElementById('copyLinkBtn').addEventListener('click', () => {
  const val = document.getElementById('inviteLinkInput').value;
  navigator.clipboard.writeText(val).then(() => {
    const btn = document.getElementById('copyLinkBtn');
    btn.textContent = '✓ Copiado';
    setTimeout(() => { btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copiar`; }, 1500);
  });
});

// ── save hint ─────────────────────────────────────────────────────────────────
document.getElementById('saveHintBtn').addEventListener('click', async () => {
  const hint = document.getElementById('hintTextarea').value.trim();
  const { ok, data } = await apiFetch('/api/groups/' + getGroupId() + '/hint', {
    method: 'PUT',
    body: JSON.stringify({ hint }),
  });
  if (ok) {
    document.getElementById('hintSavedLabel').hidden = false;
    setTimeout(() => { document.getElementById('hintSavedLabel').hidden = true; }, 2000);
  } else {
    toast(data.error || 'Falha ao salvar dica.', 'error');
  }
});

// ── draw button ───────────────────────────────────────────────────────────────
document.getElementById('drawBtn').addEventListener('click', async () => {
  if (!confirm('Realizar o sorteio agora? Esta ação não pode ser desfeita.')) return;
  const btn = document.getElementById('drawBtn');
  btn.disabled = true; btn.textContent = '🎲 Sorteando…';
  const { ok, data } = await apiFetch('/api/groups/' + getGroupId() + '/draw', { method: 'POST' });
  if (ok) {
    toast('Sorteio realizado! Os emails foram enviados.', 'success');
    setTimeout(() => location.reload(), 1200);
  } else {
    toast(data.error || 'Falha ao realizar sorteio.', 'error');
    btn.disabled = false; btn.textContent = '🎲 Realizar Sorteio';
  }
});

// ── reveal button + 3D flip ───────────────────────────────────────────────────
document.getElementById('revealBtn').addEventListener('click', async () => {
  const { ok, data } = await apiFetch('/api/groups/' + getGroupId() + '/reveal');
  if (!ok) { toast(data.error || 'Falha ao revelar.', 'error'); return; }

  document.getElementById('revealName').textContent = data.receiver_name;

  const valueBox = document.getElementById('revealValueBox');
  if (group && (group.min_value > 0 || group.max_value > 0)) {
    document.getElementById('revealValueText').textContent =
      `${fmtBRL(group.min_value)} – ${fmtBRL(group.max_value)}`;
    valueBox.hidden = false;
  } else {
    valueBox.hidden = true;
  }

  const hintBox  = document.getElementById('revealHintBox');
  const hintText = document.getElementById('revealHintText');
  if (data.receiver_hint) {
    hintText.textContent = data.receiver_hint;
    hintBox.hidden = false;
  } else {
    hintBox.hidden = true;
  }

  const overlay = document.getElementById('revealOverlay');
  overlay.hidden = false;
  document.body.style.overflow = 'hidden';
  document.getElementById('revealBtn').hidden = true;
  document.getElementById('revealedInfo').hidden = false;

  // flip card on click/tap
  const inner = document.getElementById('revealInner');
  document.getElementById('revealCard').addEventListener('click', () => {
    inner.classList.toggle('flipped');
    if (inner.classList.contains('flipped')) launchConfetti();
  }, { once: false });
});

document.getElementById('revealClose').addEventListener('click', closeReveal);
document.getElementById('revealOverlay').addEventListener('click', (e) => {
  if (e.target === document.getElementById('revealOverlay')) closeReveal();
});

function closeReveal() {
  document.getElementById('revealOverlay').hidden = true;
  document.body.style.overflow = '';
  document.querySelectorAll('.confetti-particle').forEach(el => el.remove());
}

// ── confetti ──────────────────────────────────────────────────────────────────
function launchConfetti() {
  const colors = ['#B91C1C','#EF4444','#FCD34D','#10B981','#3B82F6','#8B5CF6','#F97316'];
  for (let i = 0; i < 80; i++) {
    const p = document.createElement('div');
    p.className = 'confetti-particle';
    p.style.left = Math.random() * 100 + 'vw';
    p.style.background = colors[Math.floor(Math.random() * colors.length)];
    p.style.width = (6 + Math.random() * 8) + 'px';
    p.style.height = (6 + Math.random() * 8) + 'px';
    p.style.borderRadius = Math.random() > 0.5 ? '50%' : '2px';
    p.style.animationDuration = (1.5 + Math.random() * 2.5) + 's';
    p.style.animationDelay = (Math.random() * 0.8) + 's';
    document.body.appendChild(p);
    p.addEventListener('animationend', () => p.remove());
  }
}

// ── delete group ──────────────────────────────────────────────────────────────
document.getElementById('deleteGroupBtn').addEventListener('click', async () => {
  if (!confirm('Tem certeza? O grupo e todos os dados serão excluídos permanentemente.')) return;
  const { ok, data } = await apiFetch('/api/groups/' + getGroupId(), { method: 'DELETE' });
  if (ok) { toast('Grupo excluído.', 'info'); setTimeout(() => location.href = '/', 800); }
  else toast(data.error || 'Falha ao excluir.', 'error');
});

// ── invite by email modal ─────────────────────────────────────────────────────
document.getElementById('sendInviteBtn').addEventListener('click', () => {
  document.getElementById('modalSendInvite').hidden = false;
});
document.getElementById('closeSendInvite').addEventListener('click', () => {
  document.getElementById('modalSendInvite').hidden = true;
});
document.getElementById('modalSendInvite').addEventListener('click', (e) => {
  if (e.target === document.getElementById('modalSendInvite')) document.getElementById('modalSendInvite').hidden = true;
});

document.getElementById('confirmSendInviteBtn').addEventListener('click', async () => {
  const raw = document.getElementById('inviteEmails').value.trim();
  const emails = raw.split('\n').map(e => e.trim()).filter(e => e.includes('@'));
  const errEl = document.getElementById('inviteEmailsError');
  if (!emails.length) { errEl.textContent = 'Informe pelo menos um email válido.'; errEl.hidden = false; return; }
  errEl.hidden = true;
  const btn = document.getElementById('confirmSendInviteBtn');
  btn.disabled = true; btn.textContent = 'Enviando…';
  const { ok, data } = await apiFetch('/api/groups/' + getGroupId() + '/invite', {
    method: 'POST',
    body: JSON.stringify({ emails }),
  });
  if (ok) {
    document.getElementById('modalSendInvite').hidden = true;
    document.getElementById('inviteEmails').value = '';
    toast(`Convites enviados para ${emails.length} email(s).`, 'success');
  } else {
    errEl.textContent = data.error || 'Falha ao enviar convites.';
    errEl.hidden = false;
  }
  btn.disabled = false; btn.textContent = 'Enviar convites';
});

// ── handle ?code= (arrive from invite link) ───────────────────────────────────
async function handleInviteCode() {
  const code = new URLSearchParams(location.search).get('code');
  if (!code) return false;
  // If not logged in, let init redirect to login preserving ?code= param
  if (!getToken()) return false;
  // Look up group by invite code (public endpoint)
  const { ok, data } = await apiFetch('/api/groups/join/' + encodeURIComponent(code));
  if (!ok) { toast('Código de convite inválido.', 'error'); return true; }
  // Auto-join so membership exists before GET /api/groups/:id is called
  const joinRes = await apiFetch('/api/groups/join/' + encodeURIComponent(code), { method: 'POST' });
  if (!joinRes.ok && joinRes.data && joinRes.data.error) {
    toast(joinRes.data.error, 'error');
    return true;
  }
  history.replaceState(null, '', '/group.html?id=' + data.id);
  return false;
}

// ── init ──────────────────────────────────────────────────────────────────────
(async () => {
  const handled = await handleInviteCode();
  if (handled) return;
  if (!getToken()) {
    const code = new URLSearchParams(location.search).get('code');
    const id   = getGroupId();
    const next = id ? `/group.html?id=${id}` : (code ? `/group.html?code=${code}` : '/');
    location.href = '/login.html?next=' + encodeURIComponent(next);
    return;
  }
  const userOk = await loadUser();
  if (!userOk) return;

  const groupId = getGroupId();
  if (!groupId) { location.href = '/'; return; }

  const { ok, data } = await apiFetch('/api/groups/' + groupId);
  if (!ok) {
    if (data.error === 'Não autorizado' || data.error === 'Grupo não encontrado') {
      toast(data.error, 'error');
      setTimeout(() => location.href = '/', 1200);
    } else {
      toast(data.error || 'Falha ao carregar grupo.', 'error');
    }
    return;
  }
  renderGroup(data);
})();
