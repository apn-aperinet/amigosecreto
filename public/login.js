/* ── login.js ── auth page logic ── */
const API = '';

// ── helpers ──────────────────────────────────────────────────────────────────
function saveToken(token) { localStorage.setItem('as_token', token); }
function getToken() { return localStorage.getItem('as_token'); }

async function apiFetch(path, opts = {}) {
  const token = getToken();
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch(API + path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

function showErr(id, msg) {
  const el = document.getElementById(id);
  el.textContent = msg;
  el.hidden = false;
}
function hideErr(id) { document.getElementById(id).hidden = true; }

// ── redirect if already logged in ────────────────────────────────────────────
(async () => {
  if (getToken()) {
    const { ok } = await apiFetch('/api/auth/me');
    if (ok) { location.href = '/'; return; }
    localStorage.removeItem('as_token');
  }
})();

// ── tabs ──────────────────────────────────────────────────────────────────────
const loginForm    = document.getElementById('loginForm');
const registerForm = document.getElementById('registerForm');
const forgotSection = document.getElementById('forgotSection');

document.querySelectorAll('.auth-tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.auth-tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const tab = btn.dataset.tab;
    loginForm.hidden    = tab !== 'login';
    registerForm.hidden = tab !== 'register';
    forgotSection.hidden = true;
    hideErr('loginError'); hideErr('registerError');
  });
});

// ── Google Sign-In ────────────────────────────────────────────────────────────
async function loadGoogleSignIn(clientId) {
  if (!clientId) return;
  await new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = resolve;
    document.head.appendChild(s);
  });
  window.google.accounts.id.initialize({
    client_id: clientId,
    callback: handleGoogleCredential,
    ux_mode: 'popup',
  });
  window.google.accounts.id.renderButton(
    document.getElementById('google-signin-container'),
    { type: 'standard', shape: 'rectangular', theme: 'outline', text: 'continue_with', size: 'large', width: '100%', locale: 'pt-BR' }
  );
  document.getElementById('auth-or').hidden = false;
}

async function handleGoogleCredential(response) {
  const { ok, data } = await apiFetch('/api/auth/google', {
    method: 'POST',
    body: JSON.stringify({ credential: response.credential }),
  });
  if (ok) {
    saveToken(data.token);
    redirectAfterLogin();
  } else {
    showErr('loginError', data.error || 'Falha ao entrar com Google.');
  }
}

// ── init: load config ─────────────────────────────────────────────────────────
(async () => {
  const { ok, data } = await apiFetch('/api/config');
  if (ok && data.googleClientId) {
    loadGoogleSignIn(data.googleClientId);
  }
})();

// ── redirect target ───────────────────────────────────────────────────────────
function redirectAfterLogin() {
  const next = new URLSearchParams(location.search).get('next') || '/';
  location.href = next;
}

// ── login form ────────────────────────────────────────────────────────────────
loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideErr('loginError');
  const btn = document.getElementById('loginBtn');
  btn.disabled = true; btn.textContent = 'Entrando…';
  const { ok, data } = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: document.getElementById('loginEmail').value.trim(),
      password: document.getElementById('loginPassword').value,
    }),
  });
  if (ok) {
    saveToken(data.token);
    redirectAfterLogin();
  } else {
    showErr('loginError', data.error || 'Email ou senha incorretos.');
    btn.disabled = false; btn.textContent = 'Entrar';
  }
});

// ── register form ─────────────────────────────────────────────────────────────
registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideErr('registerError');
  const pass    = document.getElementById('regPassword').value;
  const confirm = document.getElementById('regConfirm').value;
  if (pass !== confirm) { showErr('registerError', 'As senhas não coincidem.'); return; }
  const btn = document.getElementById('registerBtn');
  btn.disabled = true; btn.textContent = 'Criando conta…';
  const { ok, data } = await apiFetch('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email: document.getElementById('regEmail').value.trim(),
      password: pass,
      displayName: document.getElementById('regName').value.trim(),
    }),
  });
  if (ok) {
    saveToken(data.token);
    redirectAfterLogin();
  } else {
    showErr('registerError', data.error || 'Falha ao criar conta.');
    btn.disabled = false; btn.textContent = 'Criar conta';
  }
});

// ── forgot password ───────────────────────────────────────────────────────────
document.getElementById('forgotLink').addEventListener('click', () => {
  loginForm.hidden = true;
  registerForm.hidden = true;
  forgotSection.hidden = false;
  document.querySelectorAll('.auth-tab').forEach(b => b.classList.remove('active'));
});

document.getElementById('backToLogin').addEventListener('click', () => {
  forgotSection.hidden = true;
  loginForm.hidden = false;
  document.querySelector('[data-tab="login"]').classList.add('active');
});

document.getElementById('forgotForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  hideErr('forgotError');
  document.getElementById('forgotSuccess').hidden = true;
  const { ok, data } = await apiFetch('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email: document.getElementById('forgotEmail').value.trim() }),
  });
  if (ok) {
    document.getElementById('forgotSuccess').hidden = false;
  } else {
    showErr('forgotError', data.error || 'Falha ao enviar email.');
  }
});
