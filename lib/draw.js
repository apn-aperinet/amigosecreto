const crypto = require("crypto");

function drawSecretSanta(members) {
  if (members.length < 2) throw new Error("Mínimo de 2 participantes para o sorteio");
  const arr = [...members];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  // Rotação cíclica: garante que ninguém tira a si mesmo
  return arr.map((m, i) => ({
    giver_id: m.user_id,
    receiver_id: arr[(i + 1) % arr.length].user_id,
  }));
}

async function performDraw(pool, groupId, emailLib) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const { rows: gr } = await client.query(
      "SELECT * FROM secret_groups WHERE id = $1 AND status = 'aguardando' FOR UPDATE",
      [groupId]
    );
    if (!gr.length) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "not_found" };
    }

    const { rows: members } = await client.query(
      `SELECT gm.user_id, u.display_name, u.email, gm.gift_hint
       FROM group_members gm
       JOIN users u ON u.id = gm.user_id
       WHERE gm.group_id = $1`,
      [groupId]
    );

    if (members.length < 2) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "not_enough_members" };
    }

    const assignments = drawSecretSanta(members);
    const byId = Object.fromEntries(members.map((m) => [m.user_id, m]));

    for (const { giver_id, receiver_id } of assignments) {
      await client.query(
        `INSERT INTO secret_draws (group_id, giver_id, receiver_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (group_id, giver_id) DO UPDATE SET receiver_id = EXCLUDED.receiver_id`,
        [groupId, giver_id, receiver_id]
      );
    }

    await client.query(
      "UPDATE secret_groups SET status = 'sorteado', drawn_at = now() WHERE id = $1",
      [groupId]
    );

    await client.query("COMMIT");

    if (emailLib) {
      setImmediate(() => {
        for (const { giver_id, receiver_id } of assignments) {
          const giver = byId[giver_id];
          const receiver = byId[receiver_id];
          emailLib
            .sendReveal(gr[0], giver.email, receiver.display_name, receiver.gift_hint)
            .catch((err) => console.error(`[draw] Email falhou para ${giver.email}:`, err));
        }
      });
    }

    return { ok: true };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function startDrawScheduler(pool, emailLib) {
  const TZ = process.env.APP_TZ || "America/Sao_Paulo";
  const run = async () => {
    try {
      const { rows } = await pool.query(
        `SELECT id FROM secret_groups
         WHERE status = 'aguardando'
           AND draw_at IS NOT NULL
           AND draw_at AT TIME ZONE '${TZ}' <= now() AT TIME ZONE '${TZ}'`
      );
      for (const { id } of rows) {
        performDraw(pool, id, emailLib)
          .then((r) => {
            if (r.ok) console.log(`[scheduler] Sorteio automático: grupo ${id}`);
          })
          .catch((err) => console.error(`[scheduler] Falha no sorteio do grupo ${id}:`, err));
      }
    } catch (err) {
      console.error("[scheduler] Erro:", err.message);
    }
  };
  run();
  setInterval(run, 60 * 1000);
}

module.exports = { drawSecretSanta, performDraw, startDrawScheduler };
