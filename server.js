require("dotenv").config();
const crypto = require("crypto");
const path = require("path");
const express = require("express");
const compression = require("compression");
const session = require("express-session");
const pgSessionStore = require("connect-pg-simple")(session);
const bcrypt = require("bcryptjs");
const { customAlphabet } = require("nanoid");

const { pool, ensureSchema } = require("./data/db");
const email = require("./lib/email");
const { performDraw, startDrawScheduler } = require("./lib/draw");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IS_DEV = process.env.NODE_ENV !== "production";
const errDetails = (err) => (IS_DEV ? { details: String(err) } : {});
const generateCode = customAlphabet("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 10);

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  console.error("FATAL: SESSION_SECRET não configurado (mínimo 32 chars).\nGere com: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"");
  process.exit(1);
}

// ---------- Rate limiting simples ----------

const loginAttempts = new Map();
function checkLoginRateLimit(ip) {
  const now = Date.now();
  const e = loginAttempts.get(ip) || { count: 0, firstAt: now };
  if (now - e.firstAt > 15 * 60 * 1000) { loginAttempts.set(ip, { count: 1, firstAt: now }); return true; }
  if (e.count >= 10) return false;
  loginAttempts.set(ip, { count: e.count + 1, firstAt: e.firstAt });
  return true;
}
setInterval(() => {
  const now = Date.now();
  loginAttempts.forEach((v, k) => { if (now - v.firstAt > 15 * 60 * 1000) loginAttempts.delete(k); });
}, 5 * 60 * 1000);

// ---------- Autenticação ----------

function getBearerToken(req) {
  const h = req.headers.authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : null;
}

async function issueAuthToken(userId, deviceLabel) {
  const token = crypto.randomBytes(32).toString("hex");
  await pool.query(
    "INSERT INTO auth_tokens (token, user_id, device_label) VALUES ($1, $2, $3)",
    [token, userId, String(deviceLabel || "").slice(0, 200)]
  );
  return token;
}

function regenerateSession(req) {
  return new Promise((resolve, reject) =>
    req.session.regenerate((err) => (err ? reject(err) : resolve()))
  );
}

async function startSession(req, user) {
  await regenerateSession(req);
  req.session.userId = user.id;
  req.session.email = user.email;
  req.session.displayName = user.display_name || user.displayName || "";
}

async function requireAuth(req, res, next) {
  if (req.session && req.session.userId) {
    req.currentUser = {
      id: req.session.userId,
      email: req.session.email,
      displayName: req.session.displayName,
    };
    return next();
  }
  const token = getBearerToken(req);
  if (token) {
    try {
      const { rows } = await pool.query(
        `SELECT t.user_id AS id, u.email, u.display_name AS "displayName"
         FROM auth_tokens t JOIN users u ON u.id = t.user_id
         WHERE t.token = $1 AND t.created_at > now() - interval '90 days'`,
        [token]
      );
      if (rows.length) {
        req.currentUser = rows[0];
        pool.query("UPDATE auth_tokens SET last_used_at = now() WHERE token = $1", [token]).catch(() => {});
        return next();
      }
    } catch {}
  }
  res.status(401).json({ error: "Não autenticado" });
}

// ---------- App ----------

const app = express();
const PORT = process.env.PORT || 3000;

if (process.env.TRUST_PROXY !== "false") app.set("trust proxy", 1);

app.use(express.json({ limit: "2mb" }));
app.use(compression());

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://accounts.google.com https://apis.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://lh3.googleusercontent.com; connect-src 'self' https://accounts.google.com https://oauth2.googleapis.com; frame-src https://accounts.google.com; frame-ancestors 'none'"
  );
  if (!IS_DEV) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});

app.use(
  session({
    store: new pgSessionStore({ pool, createTableIfMissing: true }),
    name: "as.sid",
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    proxy: process.env.TRUST_PROXY !== "false",
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.COOKIE_SECURE === "true",
      maxAge: 30 * 24 * 60 * 60 * 1000,
    },
  })
);

app.use(
  express.static(path.join(__dirname, "public"), {
    maxAge: "7d",
    etag: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
    },
  })
);

// ---------- /api/config ----------

app.get("/api/config", (req, res) => {
  res.json({ googleClientId: process.env.GOOGLE_CLIENT_ID || null });
});

// ---------- Autenticação ----------

app.post("/api/auth/register", async (req, res) => {
  if (!checkLoginRateLimit(req.ip))
    return res.status(429).json({ error: "Muitas tentativas. Aguarde 15 minutos." });

  const userEmail = String(req.body.email || "").trim().toLowerCase();
  const displayName = String(req.body.displayName || req.body.name || "").trim().slice(0, 100);
  const { password, deviceLabel } = req.body;

  if (!EMAIL_REGEX.test(userEmail)) return res.status(400).json({ error: "Email inválido" });
  if (!displayName || displayName.length < 2) return res.status(400).json({ error: "Informe seu nome (mínimo 2 caracteres)" });
  if (!password || password.length < 8) return res.status(400).json({ error: "Senha deve ter no mínimo 8 caracteres" });
  if (password.length > 128) return res.status(400).json({ error: "Senha muito longa" });

  try {
    const hash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query(
      "INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3) RETURNING id, email, display_name",
      [userEmail, hash, displayName]
    );
    const user = rows[0];
    await startSession(req, user);
    const token = await issueAuthToken(user.id, deviceLabel);
    res.status(201).json({ id: user.id, email: user.email, displayName: user.display_name, token });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "Este email já está cadastrado" });
    console.error("POST /api/auth/register falhou:", err);
    res.status(500).json({ error: "Falha ao criar conta", ...errDetails(err) });
  }
});

app.post("/api/auth/login", async (req, res) => {
  if (!checkLoginRateLimit(req.ip))
    return res.status(429).json({ error: "Muitas tentativas. Aguarde 15 minutos." });

  const userEmail = String(req.body.email || "").trim().toLowerCase();
  const { password, deviceLabel } = req.body;

  try {
    const { rows } = await pool.query(
      "SELECT id, email, password_hash, display_name FROM users WHERE email = $1",
      [userEmail]
    );
    const user = rows[0];
    const ok = user && user.password_hash
      ? await bcrypt.compare(password || "", user.password_hash)
      : false;
    if (!ok) return res.status(401).json({ error: "Email ou senha incorretos" });

    await startSession(req, user);
    const token = await issueAuthToken(user.id, deviceLabel);
    res.json({ id: user.id, email: user.email, displayName: user.display_name, token });
  } catch (err) {
    console.error("POST /api/auth/login falhou:", err);
    res.status(500).json({ error: "Falha ao entrar", ...errDetails(err) });
  }
});

app.post("/api/auth/google", async (req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID)
    return res.status(501).json({ error: "Login com Google não está configurado neste servidor" });

  if (!checkLoginRateLimit(req.ip))
    return res.status(429).json({ error: "Muitas tentativas." });

  const { credential, deviceLabel } = req.body;
  if (!credential) return res.status(400).json({ error: "Credencial ausente" });

  try {
    const r = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
    );
    if (!r.ok) return res.status(401).json({ error: "Token inválido" });

    const info = await r.json();
    if (info.aud !== process.env.GOOGLE_CLIENT_ID)
      return res.status(401).json({ error: "Token inválido (audience)" });
    if (Number(info.exp) < Date.now() / 1000)
      return res.status(401).json({ error: "Token expirado" });
    if (info.email_verified !== "true" && info.email_verified !== true)
      return res.status(401).json({ error: "Email Google não verificado" });

    const googleId = info.sub;
    const userEmail = (info.email || "").toLowerCase().trim();
    const displayName = info.name || userEmail.split("@")[0];
    const avatarUrl = info.picture || "";

    if (!userEmail) return res.status(400).json({ error: "Email ausente no token Google" });

    const client2 = await pool.connect();
    try {
      await client2.query("BEGIN");

      let { rows } = await client2.query(
        "SELECT id, email, display_name FROM users WHERE google_id = $1",
        [googleId]
      );

      if (!rows.length) {
        const byEmail = await client2.query(
          "SELECT id, email, display_name FROM users WHERE email = $1",
          [userEmail]
        );
        if (byEmail.rows.length) {
          await client2.query("UPDATE users SET google_id = $1, avatar_url = $2 WHERE id = $3", [
            googleId, avatarUrl, byEmail.rows[0].id,
          ]);
          rows = byEmail.rows;
        } else {
          const ins = await client2.query(
            "INSERT INTO users (email, display_name, google_id, avatar_url) VALUES ($1,$2,$3,$4) RETURNING id, email, display_name",
            [userEmail, displayName, googleId, avatarUrl]
          );
          rows = ins.rows;
        }
      } else {
        await client2.query("UPDATE users SET avatar_url = $1 WHERE id = $2", [avatarUrl, rows[0].id]);
      }

      await client2.query("COMMIT");

      const user = rows[0];
      await startSession(req, user);
      const token = await issueAuthToken(user.id, deviceLabel);
      res.json({ id: user.id, email: user.email, displayName: user.display_name, token });
    } catch (err) {
      await client2.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client2.release();
    }
  } catch (err) {
    console.error("POST /api/auth/google falhou:", err);
    res.status(500).json({ error: "Falha ao autenticar com Google", ...errDetails(err) });
  }
});

app.post("/api/auth/logout", async (req, res) => {
  const token = getBearerToken(req);
  if (token) await pool.query("DELETE FROM auth_tokens WHERE token = $1", [token]).catch(() => {});
  req.session.destroy(() => {
    res.clearCookie("as.sid");
    res.status(204).end();
  });
});

app.get("/api/auth/me", requireAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT id, email, display_name, avatar_url FROM users WHERE id = $1",
      [req.currentUser.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Usuário não encontrado" });
    const u = rows[0];
    res.json({ id: u.id, email: u.email, displayName: u.display_name, avatarUrl: u.avatar_url });
  } catch (err) {
    res.status(500).json({ error: "Falha ao carregar usuário" });
  }
});

app.put("/api/auth/profile", requireAuth, async (req, res) => {
  const displayName = String(req.body.displayName || "").trim().slice(0, 100);
  if (!displayName || displayName.length < 2)
    return res.status(400).json({ error: "Nome inválido (mínimo 2 caracteres)" });
  try {
    await pool.query("UPDATE users SET display_name = $1 WHERE id = $2", [displayName, req.currentUser.id]);
    req.session.displayName = displayName;
    res.json({ displayName });
  } catch (err) {
    res.status(500).json({ error: "Falha ao atualizar nome" });
  }
});

app.post("/api/auth/forgot-password", async (req, res) => {
  if (!checkLoginRateLimit(req.ip))
    return res.status(429).json({ error: "Muitas tentativas. Aguarde 15 minutos." });

  const userEmail = String(req.body.email || "").trim().toLowerCase();
  if (!EMAIL_REGEX.test(userEmail)) return res.status(400).json({ error: "Email inválido" });

  try {
    const { rows } = await pool.query("SELECT id FROM users WHERE email = $1", [userEmail]);
    if (rows.length) {
      const token = crypto.randomBytes(32).toString("hex");
      await pool.query(
        "INSERT INTO password_reset_tokens (token, user_id, expires_at) VALUES ($1,$2,now()+interval '1 hour')",
        [token, rows[0].id]
      );
      await email.sendPasswordReset(userEmail, token).catch((e) =>
        console.error("Falha ao enviar reset:", e)
      );
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: "Falha ao processar" });
  }
});

app.post("/api/auth/reset-password", async (req, res) => {
  const { token, password } = req.body;
  if (!token || !password || password.length < 8)
    return res.status(400).json({ error: "Token e senha (mínimo 8 caracteres) são obrigatórios" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      "SELECT user_id FROM password_reset_tokens WHERE token = $1 AND expires_at > now() AND used = false",
      [token]
    );
    if (!rows.length) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Link inválido ou expirado" });
    }
    const hash = await bcrypt.hash(password, 12);
    await client.query("UPDATE users SET password_hash = $1 WHERE id = $2", [hash, rows[0].user_id]);
    await client.query("UPDATE password_reset_tokens SET used = true WHERE token = $1", [token]);
    await client.query("DELETE FROM auth_tokens WHERE user_id = $1", [rows[0].user_id]);
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    res.status(500).json({ error: "Falha ao redefinir senha" });
  } finally {
    client.release();
  }
});

// ---------- Grupos ----------

app.get("/api/groups", requireAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT g.id, g.name, g.min_value, g.max_value, g.draw_at, g.drawn_at,
              g.status, g.invite_code, g.created_at, g.created_by,
              (g.created_by = $1) AS is_owner,
              (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = g.id)::int AS member_count
       FROM secret_groups g
       JOIN group_members m ON m.group_id = g.id AND m.user_id = $1
       ORDER BY g.created_at DESC`,
      [req.currentUser.id]
    );
    res.json(rows);
  } catch (err) {
    console.error("GET /api/groups falhou:", err);
    res.status(500).json({ error: "Falha ao carregar grupos" });
  }
});

app.post("/api/groups", requireAuth, async (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 150);
  if (!name || name.length < 2) return res.status(400).json({ error: "Nome inválido (mínimo 2 caracteres)" });

  const minValue = Math.max(0, parseFloat(req.body.minValue ?? req.body.min_value) || 0);
  const maxValue = Math.max(0, parseFloat(req.body.maxValue ?? req.body.max_value) || 0);
  if (maxValue > 0 && minValue > maxValue)
    return res.status(400).json({ error: "Valor mínimo não pode ser maior que o máximo" });

  let drawAt = null;
  const drawAtRaw = req.body.drawAt ?? req.body.draw_at;
  if (drawAtRaw) {
    drawAt = new Date(drawAtRaw);
    if (isNaN(drawAt.getTime())) return res.status(400).json({ error: "Data do sorteio inválida" });
    if (drawAt <= new Date()) return res.status(400).json({ error: "A data do sorteio deve ser no futuro" });
  }

  const inviteCode = generateCode();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO secret_groups (name, created_by, min_value, max_value, draw_at, invite_code)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [name, req.currentUser.id, minValue, maxValue, drawAt, inviteCode]
    );
    const group = rows[0];
    await client.query("INSERT INTO group_members (group_id, user_id) VALUES ($1,$2)", [
      group.id, req.currentUser.id,
    ]);
    await client.query("COMMIT");
    res.status(201).json({ ...group, is_owner: true, member_count: 1 });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("POST /api/groups falhou:", err);
    res.status(500).json({ error: "Falha ao criar grupo", ...errDetails(err) });
  } finally {
    client.release();
  }
});

app.get("/api/groups/join/:code", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT g.id, g.name, g.min_value, g.max_value, g.draw_at, g.status,
              u.display_name AS creator_name,
              (SELECT COUNT(*)::int FROM group_members gm WHERE gm.group_id = g.id) AS member_count
       FROM secret_groups g
       JOIN users u ON u.id = g.created_by
       WHERE g.invite_code = $1`,
      [req.params.code]
    );
    if (!rows.length) return res.status(404).json({ error: "Grupo não encontrado ou código inválido" });
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Falha ao buscar grupo" });
  }
});

app.post("/api/groups/join/:code", requireAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT id, status FROM secret_groups WHERE invite_code = $1",
      [req.params.code]
    );
    if (!rows.length) return res.status(404).json({ error: "Grupo não encontrado" });
    const group = rows[0];
    if (group.status === "sorteado")
      return res.status(409).json({ error: "O sorteio deste grupo já foi realizado" });

    const { rowCount } = await pool.query(
      "INSERT INTO group_members (group_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
      [group.id, req.currentUser.id]
    );
    res.json({ groupId: group.id, joined: rowCount > 0 });
  } catch (err) {
    console.error("POST /api/groups/join falhou:", err);
    res.status(500).json({ error: "Falha ao entrar no grupo" });
  }
});

app.get("/api/groups/:id", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: "ID inválido" });
  try {
    const { rows: mem } = await pool.query(
      "SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2",
      [id, req.currentUser.id]
    );
    if (!mem.length) return res.status(403).json({ error: "Acesso negado" });

    const { rows: gr } = await pool.query(
      `SELECT g.*, (g.created_by = $2) AS is_owner,
              (SELECT COUNT(*)::int FROM group_members gm WHERE gm.group_id = g.id) AS member_count
       FROM secret_groups g WHERE g.id = $1`,
      [id, req.currentUser.id]
    );
    if (!gr.length) return res.status(404).json({ error: "Grupo não encontrado" });

    const { rows: members } = await pool.query(
      `SELECT u.id AS user_id, u.display_name, u.email, u.avatar_url,
              gm.gift_hint, gm.joined_at,
              (u.id = g.created_by) AS is_owner,
              (u.id = $2) AS is_me
       FROM group_members gm
       JOIN users u ON u.id = gm.user_id
       JOIN secret_groups g ON g.id = gm.group_id
       WHERE gm.group_id = $1
       ORDER BY gm.joined_at`,
      [id, req.currentUser.id]
    );

    res.json({ ...gr[0], members });
  } catch (err) {
    console.error("GET /api/groups/:id falhou:", err);
    res.status(500).json({ error: "Falha ao carregar grupo", ...errDetails(err) });
  }
});

app.put("/api/groups/:id", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  try {
    const { rows } = await pool.query(
      "SELECT status FROM secret_groups WHERE id = $1 AND created_by = $2",
      [id, req.currentUser.id]
    );
    if (!rows.length) return res.status(403).json({ error: "Apenas o criador pode editar o grupo" });
    if (rows[0].status === "sorteado")
      return res.status(409).json({ error: "Não é possível editar após o sorteio" });

    const name = String(req.body.name || "").trim().slice(0, 150);
    if (!name || name.length < 2) return res.status(400).json({ error: "Nome inválido" });

    const minValue = Math.max(0, parseFloat(req.body.minValue ?? req.body.min_value) || 0);
    const maxValue = Math.max(0, parseFloat(req.body.maxValue ?? req.body.max_value) || 0);
    if (maxValue > 0 && minValue > maxValue)
      return res.status(400).json({ error: "Valor mínimo não pode ser maior que o máximo" });

    let drawAt = null;
    const drawAtRaw = req.body.drawAt ?? req.body.draw_at;
    if (drawAtRaw) {
      drawAt = new Date(drawAtRaw);
      if (isNaN(drawAt.getTime())) return res.status(400).json({ error: "Data inválida" });
      if (drawAt <= new Date()) return res.status(400).json({ error: "A data do sorteio deve ser no futuro" });
    }

    const { rows: updated } = await pool.query(
      "UPDATE secret_groups SET name=$1, min_value=$2, max_value=$3, draw_at=$4 WHERE id=$5 RETURNING *",
      [name, minValue, maxValue, drawAt, id]
    );
    res.json(updated[0]);
  } catch (err) {
    res.status(500).json({ error: "Falha ao atualizar grupo" });
  }
});

app.delete("/api/groups/:id", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  try {
    const { rowCount } = await pool.query(
      "DELETE FROM secret_groups WHERE id = $1 AND created_by = $2",
      [id, req.currentUser.id]
    );
    if (!rowCount) return res.status(403).json({ error: "Apenas o criador pode excluir o grupo" });
    res.status(204).end();
  } catch (err) {
    res.status(500).json({ error: "Falha ao excluir grupo" });
  }
});

app.put("/api/groups/:id/hint", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const hint = String(req.body.hint || "").trim().slice(0, 500);
  try {
    const { rowCount } = await pool.query(
      "UPDATE group_members SET gift_hint = $1 WHERE group_id = $2 AND user_id = $3",
      [hint, id, req.currentUser.id]
    );
    if (!rowCount) return res.status(403).json({ error: "Você não é membro deste grupo" });
    res.json({ ok: true, hint });
  } catch (err) {
    res.status(500).json({ error: "Falha ao salvar dica" });
  }
});

app.post("/api/groups/:id/draw", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  try {
    const { rows } = await pool.query(
      "SELECT 1 FROM secret_groups WHERE id = $1 AND created_by = $2",
      [id, req.currentUser.id]
    );
    if (!rows.length) return res.status(403).json({ error: "Apenas o criador pode realizar o sorteio" });

    const result = await performDraw(pool, id, email);
    if (!result.ok) {
      if (result.reason === "not_found")
        return res.status(409).json({ error: "Grupo não encontrado ou sorteio já realizado" });
      if (result.reason === "not_enough_members")
        return res.status(400).json({ error: "O grupo precisa de pelo menos 2 participantes para o sorteio" });
      return res.status(500).json({ error: "Falha no sorteio" });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error("POST /api/groups/:id/draw falhou:", err);
    res.status(500).json({ error: "Falha ao realizar o sorteio", ...errDetails(err) });
  }
});

app.get("/api/groups/:id/reveal", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  try {
    const { rows: mem } = await pool.query(
      "SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2",
      [id, req.currentUser.id]
    );
    if (!mem.length) return res.status(403).json({ error: "Acesso negado" });

    const { rows } = await pool.query(
      `SELECT u.display_name AS receiver_name, u.email AS receiver_email,
              u.avatar_url AS receiver_avatar, gm.gift_hint AS receiver_hint
       FROM secret_draws sd
       JOIN users u ON u.id = sd.receiver_id
       JOIN group_members gm ON gm.group_id = sd.group_id AND gm.user_id = sd.receiver_id
       WHERE sd.group_id = $1 AND sd.giver_id = $2`,
      [id, req.currentUser.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Sorteio ainda não realizado" });

    await pool.query(
      "UPDATE secret_draws SET revealed_at = COALESCE(revealed_at, now()) WHERE group_id = $1 AND giver_id = $2",
      [id, req.currentUser.id]
    );
    res.json(rows[0]);
  } catch (err) {
    console.error("GET /api/groups/:id/reveal falhou:", err);
    res.status(500).json({ error: "Falha ao buscar sorteio" });
  }
});

app.post("/api/groups/:id/invite", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const emails = Array.isArray(req.body.emails) ? req.body.emails.slice(0, 20) : [];
  if (!emails.length) return res.status(400).json({ error: "Nenhum email informado" });

  try {
    const { rows } = await pool.query(
      "SELECT name, invite_code FROM secret_groups WHERE id = $1 AND created_by = $2",
      [id, req.currentUser.id]
    );
    if (!rows.length) return res.status(403).json({ error: "Apenas o criador pode enviar convites" });

    let sent = 0;
    for (const em of emails) {
      if (EMAIL_REGEX.test(em.trim())) {
        await email
          .sendInvite(em.trim(), rows[0].name, req.currentUser.displayName, rows[0].invite_code)
          .catch((e) => console.error("Convite falhou para", em, e));
        sent++;
      }
    }
    res.json({ sent });
  } catch (err) {
    res.status(500).json({ error: "Falha ao enviar convites" });
  }
});

// ---------- Error handler ----------

app.use((err, req, res, next) => {
  console.error("Erro não tratado:", err);
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({ error: "Erro inesperado", ...errDetails(err) });
});

// ---------- Start ----------

process.on("unhandledRejection", (err) => console.error("UnhandledRejection:", err));

ensureSchema()
  .then(() => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Amigo Secreto rodando em http://localhost:${PORT}`);
      startDrawScheduler(pool, email);
    });
  })
  .catch((err) => {
    console.error("Falha ao preparar banco de dados:", err);
    process.exit(1);
  });
