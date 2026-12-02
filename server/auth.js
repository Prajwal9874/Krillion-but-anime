/**
 * Friend and owner passwords. With neither set, everyone may play and the
 * person at this computer is the owner (how it works on your own machine).
 */
import crypto from 'node:crypto';

const COOKIE = 'anikrillion_session';
const DAYS = 30;
const MAX_FAILS = 8; // wrong passwords per visitor in 5 minutes
const MAX_FAILS_ALL = 40; // and in total
const FAIL_WINDOW = 5 * 60 * 1000;

export function createAuth({ friendPassword = '', ownerPassword = '', secret = '', hosted = false } = {}) {
  const key = secret || crypto.randomBytes(32).toString('hex');
  const protectedGame = Boolean(friendPassword || ownerPassword);
  const hmac = (text) => crypto.createHmac('sha256', key).update(text).digest('base64url');
  const same = (a, b) => {
    const [x, y] = [hmac(a), hmac(b)]; // equal length, so comparing leaks nothing
    return crypto.timingSafeEqual(Buffer.from(x), Buffer.from(y));
  };
  const passwordFor = (role) => (role === 'owner' ? ownerPassword : friendPassword);
  // The password is part of the signature, so changing it signs everyone out
  const sign = (body, role) => hmac(`${body}|${hmac(passwordFor(role))}`);

  function readCookie(req) {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === COOKIE) return rest.join('=');
    }
    return '';
  }

  function session(req) {
    const [role, id, expires, sig] = readCookie(req).split('.');
    if (!sig || !['friend', 'owner'].includes(role) || !passwordFor(role)) return null;
    if (!same(sig, sign(`${role}.${id}.${expires}`, role))) return null;
    if (!(Number(expires) > Date.now())) return null;
    return { role, id };
  }

  /** Someone sitting at the computer that runs the game. Never true online. */
  function atThisComputer(req) {
    if (hosted || protectedGame) return false;
    const addr = req.socket.remoteAddress || '';
    const host = String(req.headers.host || '').replace(/:\d+$/, '');
    return (
      ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(addr) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(host) &&
      !req.headers['x-forwarded-for']
    );
  }

  function sameSite(req) {
    if (!req.headers.origin) return true;
    try {
      return new URL(req.headers.origin).host === req.headers.host;
    } catch {
      return false;
    }
  }

  let fails = [];
  const visitor = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '?');

  return {
    protectedGame,
    session,
    /** May this visitor use the game's API? Online with no password set, nobody may. */
    allowed(req) {
      if (!protectedGame) return !hosted;
      return Boolean(session(req));
    },
    isOwner(req) {
      return sameSite(req) && (session(req)?.role === 'owner' || atThisComputer(req));
    },
    /** One key per signed-in player, because online everyone can share one address. */
    playerKey(req) {
      return session(req)?.id || req.socket.remoteAddress || '?';
    },
    /** Returns { role, cookie } or { error, status }. */
    login(req, password) {
      const now = Date.now();
      const who = visitor(req);
      fails = fails.filter((f) => now - f.at < FAIL_WINDOW);
      if (fails.length >= MAX_FAILS_ALL || fails.filter((f) => f.who === who).length >= MAX_FAILS) {
        return { status: 429, error: 'Too many wrong passwords. Wait 5 minutes.' };
      }
      const given = String(password || '').slice(0, 200);
      const role = ownerPassword && same(given, ownerPassword) ? 'owner' : friendPassword && same(given, friendPassword) ? 'friend' : null;
      if (!role || !sameSite(req)) {
        fails.push({ who, at: now });
        return { status: 401, error: 'Wrong password.' };
      }
      const body = `${role}.${crypto.randomBytes(9).toString('base64url')}.${now + DAYS * 86400000}`;
      const secure = hosted || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return { role, cookie: `${COOKIE}=${body}.${sign(body, role)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${secure}` };
    }
  };
}

/** Keeps one player, and everyone together, from using up the AI. */
export function createLimiter({ perPlayer = 20, total = 60, windowMs = 60000 } = {}) {
  let hits = [];
  return (who) => {
    const now = Date.now();
    hits = hits.filter((h) => now - h.at < windowMs);
    if (hits.length >= total || hits.filter((h) => h.who === who).length >= perPlayer) return false;
    hits.push({ who, at: now });
    return true;
  };
}
