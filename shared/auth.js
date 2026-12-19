'use strict';

const crypto = require('node:crypto');
const { loadEnv } = require('./env');

loadEnv();

const JWT_SECRET = process.env.JWT_SECRET || 'cloudmart-dev-secret-change-in-prod';

const ROLE_PERMISSIONS = {
  customer: [
    'catalogue:read',
    'orders:create',
    'orders:read:own',
    'analytics:read',
  ],
  operator: [
    'catalogue:read',
    'catalogue:ingest',
    'orders:create',
    'orders:read:all',
    'orders:update',
    'analytics:read',
    'analytics:ingest',
    'chaos:control',
    'metrics:read',
  ],
  admin: [
    'catalogue:read',
    'catalogue:ingest',
    'orders:create',
    'orders:read:all',
    'orders:update',
    'analytics:read',
    'analytics:ingest',
    'chaos:control',
    'metrics:read',
    'scale:control',
    'audit:read',
  ],
};

const DEMO_USERS = {
  'customer@cloudmart.io': { id: 'cust-101', name: 'Aarav Mehta', role: 'customer' },
  'operator@cloudmart.io': { id: 'ops-201', name: 'Priya Nair', role: 'operator' },
  'admin@cloudmart.io': { id: 'adm-001', name: 'Avinash Kumar', role: 'admin' },
};

function base64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function unbase64url(str) {
  const pad = 4 - (str.length % 4 || 4);
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad === 4 ? 0 : pad);
  return Buffer.from(normalized, 'base64').toString('utf8');
}

function signToken(payload, ttlSeconds = 3600) {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64url(
    JSON.stringify({
      ...payload,
      iat: now,
      exp: now + ttlSeconds,
      iss: 'cloudmart-iam',
    })
  );
  const signature = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${body}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${header}.${body}.${signature}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${body}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const claims = JSON.parse(unbase64url(body));
    if (claims.exp && claims.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return claims;
  } catch (_) {
    return null;
  }
}

function extractUser(req) {
  const authHeader = req.headers['authorization'] || req.headers['Authorization'] || '';
  if (authHeader.startsWith('Bearer ')) {
    const claims = verifyToken(authHeader.slice(7).trim());
    if (claims) return claims;
    return { invalid: true };
  }
  return null;
}

function hasPermission(role, permission) {
  const perms = ROLE_PERMISSIONS[role];
  if (!perms) return false;
  return perms.includes(permission);
}

function issueDemoToken(roleOrEmail) {
  const key = Object.keys(DEMO_USERS).find(
    (email) => email === roleOrEmail || DEMO_USERS[email].role === roleOrEmail
  );
  if (!key) return null;
  const user = DEMO_USERS[key];
  const token = signToken({
    sub: user.id,
    email: key,
    name: user.name,
    role: user.role,
  });
  return {
    token,
    user: { ...user, email: key, permissions: ROLE_PERMISSIONS[user.role] },
  };
}

module.exports = {
  ROLE_PERMISSIONS,
  DEMO_USERS,
  signToken,
  verifyToken,
  extractUser,
  hasPermission,
  issueDemoToken,
};
