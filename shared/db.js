'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { loadEnv } = require('./env');

loadEnv();

let pgPool = null;
let sqliteDb = null;
let mode = null;
let schemaPromise = null;

function getDbMode() {
  if (mode) return mode;
  mode = process.env.DATABASE_URL ? 'postgres' : 'sqlite';
  return mode;
}

function getPgPool(connectionString) {
  const { Pool } = require('pg');
  const conn = connectionString || process.env.DATABASE_URL;
  const isLocal = conn.includes('localhost') || conn.includes('127.0.0.1') || conn.includes('@postgres:');
  const pool = new Pool({
    connectionString: conn,
    max: Number(process.env.PG_POOL_MAX || 8),
    idleTimeoutMillis: 20000,
    connectionTimeoutMillis: 10000,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });
  try {
    const { attachDatabasePool } = require('@vercel/functions');
    if (typeof attachDatabasePool === 'function') {
      attachDatabasePool(pool);
    }
  } catch (_) {
    // Running outside Vercel runtime
  }
  return pool;
}

function getSqliteDb() {
  if (sqliteDb) return sqliteDb;
  const { DatabaseSync } = require('node:sqlite');
  const dbPath = path.resolve(process.cwd(), process.env.SQLITE_PATH || './data/cloudmart.db');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  sqliteDb = new DatabaseSync(dbPath);
  sqliteDb.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  return sqliteDb;
}

function toSqliteSql(sql) {
  return sql
    .replace(/\$\d+/g, '?')
    .replace(/DEFAULT\s+NOW\(\)/gi, "DEFAULT (datetime('now'))")
    .replace(/NOW\(\)/gi, "datetime('now')")
    .replace(/TIMESTAMPTZ/gi, 'TEXT')
    .replace(/DOUBLE PRECISION/gi, 'REAL')
    .replace(/BIGSERIAL PRIMARY KEY/gi, 'INTEGER PRIMARY KEY AUTOINCREMENT');
}

async function query(sql, params = []) {
  if (getDbMode() === 'postgres') {
    if (!pgPool) pgPool = getPgPool();
    const res = await pgPool.query(sql, params);
    return { rows: res.rows, rowCount: res.rowCount };
  }
  const db = getSqliteDb();
  const converted = toSqliteSql(sql);
  const trimmed = converted.trim().toUpperCase();
  if (trimmed.startsWith('SELECT') || trimmed.startsWith('WITH') || converted.toUpperCase().includes('RETURNING')) {
    const stmt = db.prepare(converted);
    const rows = stmt.all(...params);
    return { rows, rowCount: rows.length };
  }
  const stmt = db.prepare(converted);
  const info = stmt.run(...params);
  return { rows: [], rowCount: Number(info.changes || 0) };
}

async function initSchema() {
  if (schemaPromise) return schemaPromise;
  schemaPromise = (async () => {
    const schemaPath = path.resolve(__dirname, '../infra/sql/schema.sql');
    const rawSql = fs.readFileSync(schemaPath, 'utf8');
    if (getDbMode() === 'postgres') {
      // Prefer direct (unpooled) connection for schema migrations when available
      const migrationConn = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
      const migPool = getPgPool(migrationConn);
      try {
        await migPool.query(rawSql);
      } finally {
        await migPool.end();
      }
      return;
    }
    const db = getSqliteDb();
    db.exec(toSqliteSql(rawSql));
  })();
  return schemaPromise;
}

async function closeDb() {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
  if (sqliteDb) {
    sqliteDb.close();
    sqliteDb = null;
  }
  schemaPromise = null;
}

function getDbInfo() {
  const m = getDbMode();
  if (m === 'postgres') {
    const url = process.env.DATABASE_URL || '';
    const isNeon = url.includes('neon.tech');
    const isPooled = url.includes('-pooler');
    return {
      engine: 'PostgreSQL 18 (Lakebase Postgres)',
      provider: isNeon ? 'Neon PaaS (aws-ap-southeast-1)' : 'PostgreSQL Container',
      pooled: isPooled,
    };
  }
  return {
    engine: 'SQLite (WAL local fallback)',
    provider: 'Local Development',
    pooled: false,
  };
}

module.exports = { query, initSchema, closeDb, getDbMode, getDbInfo };
