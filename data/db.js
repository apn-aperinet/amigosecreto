const fs = require("fs");
const path = require("path");
require("dotenv").config();
const { Pool, types } = require("pg");

types.setTypeParser(1082, (v) => v);

const CFG = {
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  ssl: process.env.PGSSLMODE === "require" ? { rejectUnauthorized: false } : false,
};

const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, ...CFG })
  : new Pool({
      host: process.env.PGHOST || "localhost",
      port: Number(process.env.PGPORT) || 5432,
      user: process.env.PGUSER || "postgres",
      password: process.env.PGPASSWORD || "",
      database: process.env.PGDATABASE || "amigo_secreto",
      ...CFG,
    });

pool.on("error", (err) => console.error("Erro no pool PostgreSQL:", err.message));

async function ensureSchema() {
  const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  try {
    await pool.query(sql);
  } catch (err) {
    if (err.code === "42501") {
      console.warn("Aviso: sem permissão DDL — rode manualmente como postgres.");
    } else {
      throw err;
    }
  }
}

module.exports = { pool, ensureSchema };
