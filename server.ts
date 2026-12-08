import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const PORT = 3000;
const ROOT_DIR = process.cwd();
const SECRET_STORE_PATH = path.resolve(ROOT_DIR, '.organizer-secret.json');
const FIREBASE_CONFIG_PATH = path.resolve(ROOT_DIR, 'firebase-applet-config.json');
const SESSION_SIGNING_KEY = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const CHALLENGE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

interface FirebaseClientConfig {
  projectId?: string;
}

function loadFirebaseProjectId(): string {
  try {
    const raw = fs.readFileSync(FIREBASE_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as FirebaseClientConfig;
    return typeof parsed.projectId === 'string' ? parsed.projectId : '';
  } catch {
    return '';
  }
}

const projectId = loadFirebaseProjectId();
const adminApp = getApps().length
  ? getApp()
  : initializeApp(projectId ? { projectId } : undefined);
const adminAuth = getAdminAuth(adminApp);

interface PasswordHashRecord {
  salt: string;
  hash: string;
}

interface CoOrganizerRecord {
  email: string;
  name: string;
  password?: PasswordHashRecord;
  updatedAt: string;
}

interface SecretStore {
  primary?: PasswordHashRecord & { createdAt: string };
  coOrganizer?: CoOrganizerRecord | null;
}

type OrganizerRole = 'primary' | 'co_organizer';

interface ChallengePayload {
  stage: 'challenge';
  tier: 'primary' | 'co_organizer';
  iat: number;
  exp: number;
}

interface SessionPayload {
  stage: 'session';
  role: OrganizerRole;
  uid: string;
  email: string;
  iat: number;
  exp: number;
}

// Brute-force lockout tracker per IP
const failedAttempts = new Map<string, { count: number; lockedUntil: number; windowEnd: number }>();

function isIpLocked(ip: string): { locked: boolean; retryMinutes: number } {
  const now = Date.now();
  const entry = failedAttempts.get(ip);
  if (!entry) return { locked: false, retryMinutes: 0 };
  if (entry.lockedUntil > now) {
    return { locked: true, retryMinutes: Math.ceil((entry.lockedUntil - now) / 60000) };
  }
  if (now > entry.windowEnd) {
    failedAttempts.delete(ip);
  }
  return { locked: false, retryMinutes: 0 };
}

function recordFailedAttempt(ip: string): void {
  const now = Date.now();
  const entry = failedAttempts.get(ip);
  if (!entry || now > entry.windowEnd) {
    failedAttempts.set(ip, { count: 1, lockedUntil: 0, windowEnd: now + LOCKOUT_WINDOW_MS });
    return;
  }
  entry.count += 1;
  if (entry.count >= MAX_FAILED_ATTEMPTS) {
    entry.lockedUntil = now + LOCKOUT_WINDOW_MS;
  }
}

function clearFailedAttempts(ip: string): void {
  failedAttempts.delete(ip);
}

function getPrimaryOrganizerEmail(): string {
  const envVal = process.env.PRIMARY_ORGANIZER_EMAIL;
  if (typeof envVal === 'string' && envVal.trim()) {
    return envVal.trim().toLowerCase();
  }
  return 'adarshbtw@gmail.com';
}

function getEnvPrimaryPassword(): string {
  const val = process.env.ORGANIZER_PASSWORD;
  return typeof val === 'string' ? val.trim() : '';
}

function getEnvCoOrganizer(): { email: string; password: string } | null {
  const email = typeof process.env.CO_ORGANIZER_EMAIL === 'string'
    ? process.env.CO_ORGANIZER_EMAIL.trim().toLowerCase()
    : '';
  if (!email) return null;
  const password = typeof process.env.CO_ORGANIZER_PASSWORD === 'string'
    ? process.env.CO_ORGANIZER_PASSWORD.trim()
    : '';
  return { email, password };
}

function readSecretStore(): SecretStore {
  try {
    if (!fs.existsSync(SECRET_STORE_PATH)) return {};
    const raw = fs.readFileSync(SECRET_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as SecretStore;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSecretStore(store: SecretStore): void {
  fs.writeFileSync(SECRET_STORE_PATH, JSON.stringify(store), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

function hashPassword(password: string): PasswordHashRecord {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifySecretString(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function verifyStoredHash(provided: string, stored: PasswordHashRecord): boolean {
  const derived = crypto.scryptSync(provided, stored.salt, 64);
  const expected = Buffer.from(stored.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signPayload<T extends object>(payload: T): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySignedToken<T extends { exp: number }>(token: string): T | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function extractBearer(req: Request): string {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return '';
  return authHeader.slice('Bearer '.length).trim();
}

interface AuthenticatedRequest extends Request {
  organizerSession?: SessionPayload;
}

function requireOrganizerSession(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Organizer authentication required.' });
    return;
  }
  const payload = verifySignedToken<SessionPayload>(token);
  if (!payload || payload.stage !== 'session') {
    res.status(401).json({ error: 'Organizer session expired or invalid.' });
    return;
  }
  req.organizerSession = payload;
  next();
}

function getActiveCoOrganizer(store: SecretStore): {
  email: string;
  name: string;
  passwordRecord?: PasswordHashRecord;
  envPassword?: string;
} | null {
  const envCo = getEnvCoOrganizer();
  if (envCo) {
    return {
      email: envCo.email,
      name: 'Co-Organizer',
      envPassword: envCo.password || undefined,
    };
  }
  if (store.coOrganizer) {
    return {
      email: (store.coOrganizer.email || '').toLowerCase(),
      name: store.coOrganizer.name || 'Co-Organizer',
      passwordRecord: store.coOrganizer.password,
    };
  }
  return null;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Never expose emails, secret source, or co-organizer info to unauthenticated callers
  app.get('/api/organizer/status', (_req, res) => {
    const envPass = getEnvPrimaryPassword();
    const store = readSecretStore();
    const configured = envPass.length > 0 || Boolean(store.primary);
    res.json({ configured });
  });

  // First-run primary organizer password setup
  app.post('/api/organizer/setup', (req, res) => {
    const ip = req.ip || 'unknown';
    const lock = isIpLocked(ip);
    if (lock.locked) {
      res.status(429).json({ error: `Too many attempts. Try again in ${lock.retryMinutes} minute(s).` });
      return;
    }

    if (getEnvPrimaryPassword().length > 0) {
      res.status(409).json({ error: 'Organizer password is already configured.' });
      return;
    }

    const existingStore = readSecretStore();
    if (existingStore.primary) {
      res.status(409).json({ error: 'Organizer password has already been claimed.' });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 4 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 4 and 128 characters.' });
      return;
    }

    const { salt, hash } = hashPassword(password);
    const updatedStore: SecretStore = {
      ...existingStore,
      primary: {
        salt,
        hash,
        createdAt: new Date().toISOString(),
      },
    };

    try {
      if (!fs.existsSync(SECRET_STORE_PATH)) {
        fs.writeFileSync(SECRET_STORE_PATH, JSON.stringify(updatedStore), {
          encoding: 'utf8',
          flag: 'wx',
          mode: 0o600,
        });
      } else {
        writeSecretStore(updatedStore);
      }
    } catch {
      res.status(500).json({ error: 'Unable to save organizer password.' });
      return;
    }

    const now = Date.now();
    const challengeToken = signPayload<ChallengePayload>({
      stage: 'challenge',
      tier: 'primary',
      iat: now,
      exp: now + CHALLENGE_TTL_MS,
    });
    res.status(201).json({ challengeToken, expiresAt: now + CHALLENGE_TTL_MS });
  });

  // Step 1 of Organizer Login: Verify organizer or co-organizer password on server
  app.post('/api/organizer/login', (req, res) => {
    const ip = req.ip || 'unknown';
    const lock = isIpLocked(ip);
    if (lock.locked) {
      res.status(429).json({ error: `Too many failed attempts. Try again in ${lock.retryMinutes} minute(s).` });
      return;
    }

    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length === 0 || password.length > 128) {
      res.status(400).json({ error: 'Please enter an organizer password.' });
      return;
    }

    const store = readSecretStore();
    const envPrimary = getEnvPrimaryPassword();
    const primaryConfigured = envPrimary.length > 0 || Boolean(store.primary);
    if (!primaryConfigured) {
      res.status(412).json({ error: 'Organizer password has not been set up yet.' });
      return;
    }

    const coOrg = getActiveCoOrganizer(store);
    const checkCoFirst = Boolean(rawName && coOrg && coOrg.name.toLowerCase() === rawName);

    let matchedTier: 'primary' | 'co_organizer' | null = null;
    const tryPrimary = () => {
      if (envPrimary.length > 0) {
        if (verifySecretString(password, envPrimary)) matchedTier = 'primary';
      } else if (store.primary && verifyStoredHash(password, store.primary)) {
        matchedTier = 'primary';
      }
    };
    const tryCoOrg = () => {
      if (!coOrg) return;
      if (coOrg.envPassword && verifySecretString(password, coOrg.envPassword)) {
        matchedTier = 'co_organizer';
      } else if (coOrg.passwordRecord && verifyStoredHash(password, coOrg.passwordRecord)) {
        matchedTier = 'co_organizer';
      }
    };

    if (checkCoFirst) {
      tryCoOrg();
    } else if (rawName && rawName === 'adarsh') {
      tryPrimary();
    } else {
      tryPrimary();
      if (!matchedTier) tryCoOrg();
    }

    if (!matchedTier) {
      recordFailedAttempt(ip);
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    clearFailedAttempts(ip);
    const now = Date.now();
    const challengeToken = signPayload<ChallengePayload>({
      stage: 'challenge',
      tier: matchedTier,
      iat: now,
      exp: now + CHALLENGE_TTL_MS,
    });
    res.json({ challengeToken, expiresAt: now + CHALLENGE_TTL_MS });
  });

  // Step 2 of Organizer Login: Verify Firebase Google ID Token against backend allowlist
  app.post('/api/organizer/authorize', async (req, res) => {
    const challengeRaw = extractBearer(req);
    const challenge = challengeRaw ? verifySignedToken<ChallengePayload>(challengeRaw) : null;
    if (!challenge || challenge.stage !== 'challenge') {
      res.status(401).json({ error: 'Password verification required before authorizing.' });
      return;
    }

    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    if (!idToken) {
      res.status(400).json({ error: 'Missing Google sign-in token.' });
      return;
    }

    try {
      const decoded = await adminAuth.verifyIdToken(idToken);
      if (!decoded.email_verified || !decoded.email) {
        res.status(403).json({ error: 'Verified email account required.' });
        return;
      }

      const callerEmail = decoded.email.toLowerCase();
      const primaryEmail = getPrimaryOrganizerEmail();
      const store = readSecretStore();
      const coOrg = getActiveCoOrganizer(store);

      let grantedRole: OrganizerRole | null = null;
      if (callerEmail === primaryEmail && challenge.tier === 'primary') {
        grantedRole = 'primary';
      } else if (challenge.tier === 'co_organizer' && (!coOrg || !coOrg.email)) {
        res.status(403).json({
          error: 'Co-organizer Google email has not been linked yet. Ask the primary organizer to add it under Co-Organizer & Security.',
        });
        return;
      } else if (coOrg && coOrg.email && callerEmail === coOrg.email) {
        const hasDedicatedCoPw = Boolean(coOrg.envPassword || coOrg.passwordRecord);
        if (challenge.tier === 'co_organizer' || (!hasDedicatedCoPw && challenge.tier === 'primary')) {
          grantedRole = 'co_organizer';
        }
      }

      if (!grantedRole) {
        res.status(403).json({ error: 'Access denied. This account does not have organizer privileges.' });
        return;
      }

      const now = Date.now();
      const sessionPayload: SessionPayload = {
        stage: 'session',
        role: grantedRole,
        uid: decoded.uid,
        email: callerEmail,
        iat: now,
        exp: now + SESSION_TTL_MS,
      };
      const sessionToken = signPayload(sessionPayload);
      res.json({
        sessionToken,
        role: grantedRole,
        canChangePassword: grantedRole === 'primary' && getEnvPrimaryPassword().length === 0,
        expiresAt: sessionPayload.exp,
      });
    } catch {
      res.status(401).json({ error: 'Invalid or expired Google sign-in token.' });
    }
  });

  // Protected Co-Organizer read (Organizer Session required)
  app.get('/api/organizer/co-organizer', requireOrganizerSession, (req: AuthenticatedRequest, res) => {
    const store = readSecretStore();
    const coOrg = getActiveCoOrganizer(store);
    if (!coOrg) {
      res.json({ coOrganizer: null, managedByEnv: Boolean(getEnvCoOrganizer()) });
      return;
    }
    res.json({
      coOrganizer: {
        email: coOrg.email,
        name: coOrg.name,
        hasSeparatePassword: Boolean(coOrg.envPassword || coOrg.passwordRecord),
      },
      managedByEnv: Boolean(getEnvCoOrganizer()),
      viewerRole: req.organizerSession?.role,
    });
  });

  // Primary-Organizer-only: Set or update the 2nd Organizer on backend
  app.post('/api/organizer/co-organizer', requireOrganizerSession, async (req: AuthenticatedRequest, res) => {
    if (req.organizerSession?.role !== 'primary') {
      res.status(403).json({ error: 'Only the primary organizer can manage co-organizer access.' });
      return;
    }
    if (getEnvCoOrganizer()) {
      res.status(409).json({ error: 'Co-organizer is configured via environment variables.' });
      return;
    }

    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    try {
      const decoded = await adminAuth.verifyIdToken(idToken);
      if (!decoded.email_verified || decoded.email?.toLowerCase() !== getPrimaryOrganizerEmail()) {
        res.status(403).json({ error: 'Primary organizer verification failed.' });
        return;
      }
    } catch {
      res.status(401).json({ error: 'Invalid Google session token.' });
      return;
    }

    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rawEmail) || rawEmail.length > 160) {
      res.status(400).json({ error: 'Please enter a valid Google email address for the co-organizer.' });
      return;
    }
    if (rawEmail === getPrimaryOrganizerEmail()) {
      res.status(400).json({ error: 'Co-organizer email must be different from the primary organizer email.' });
      return;
    }
    if (!rawName || rawName.length > 80) {
      res.status(400).json({ error: 'Please enter the co-organizer display name.' });
      return;
    }
    if (rawPassword && (rawPassword.length < 4 || rawPassword.length > 128)) {
      res.status(400).json({ error: 'Co-organizer password must be 4–128 characters (or leave blank).' });
      return;
    }

    const store = readSecretStore();
    const passwordRecord = rawPassword
      ? hashPassword(rawPassword)
      : store.coOrganizer?.password;

    store.coOrganizer = {
      email: rawEmail,
      name: rawName,
      password: passwordRecord,
      updatedAt: new Date().toISOString(),
    };
    writeSecretStore(store);

    res.json({
      coOrganizer: {
        email: rawEmail,
        name: rawName,
        hasSeparatePassword: Boolean(passwordRecord),
      },
    });
  });

  // Primary-Organizer-only: Remove the 2nd Organizer
  app.delete('/api/organizer/co-organizer', requireOrganizerSession, async (req: AuthenticatedRequest, res) => {
    if (req.organizerSession?.role !== 'primary') {
      res.status(403).json({ error: 'Only the primary organizer can remove a co-organizer.' });
      return;
    }
    if (getEnvCoOrganizer()) {
      res.status(409).json({ error: 'Co-organizer is configured via environment variables.' });
      return;
    }

    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    try {
      const decoded = await adminAuth.verifyIdToken(idToken);
      if (!decoded.email_verified || decoded.email?.toLowerCase() !== getPrimaryOrganizerEmail()) {
        res.status(403).json({ error: 'Primary organizer verification failed.' });
        return;
      }
    } catch {
      res.status(401).json({ error: 'Invalid Google session token.' });
      return;
    }

    const store = readSecretStore();
    store.coOrganizer = null;
    writeSecretStore(store);
    res.json({ ok: true });
  });

  // Primary-Organizer-only: Change primary password
  app.post('/api/organizer/change-password', requireOrganizerSession, (req: AuthenticatedRequest, res) => {
    if (req.organizerSession?.role !== 'primary') {
      res.status(403).json({ error: 'Only the primary organizer can change the primary password.' });
      return;
    }
    if (getEnvPrimaryPassword().length > 0) {
      res.status(409).json({ error: 'Password is managed by environment secret ORGANIZER_PASSWORD.' });
      return;
    }

    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (newPassword.length < 4 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be between 4 and 128 characters.' });
      return;
    }

    const store = readSecretStore();
    if (!store.primary || !verifyStoredHash(currentPassword, store.primary)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    const { salt, hash } = hashPassword(newPassword);
    store.primary = {
      salt,
      hash,
      createdAt: store.primary.createdAt,
    };
    writeSecretStore(store);
    res.json({ ok: true });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GuestPass server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
