import { isFourCharacterPassword, players } from '../public/players.js';
import { translate } from '../public/i18n.js';
import { createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OWNER_TOKEN = /^(\d{10})\.([a-f0-9]{64})$/;
const MAX_SLOT = 2147483640;
const derive = promisify(scrypt);
const passwordHash = (password, salt) => derive(password, Buffer.from(salt, 'hex'), 64);
const sessionMac = (jersey, expires) => createHmac('sha256', process.env.SUPABASE_SECRET_KEY?.trim())
  .update('doran-owner:' + jersey + ':' + expires).digest();
const validPassword = (value) => isFourCharacterPassword(value) ||
  (typeof value === 'string' && value.length >= 6 && value.length <= 72 && value.trim().length > 0);

function canRead(jersey, token) {
  const match = typeof token === 'string' && token.match(OWNER_TOKEN);
  return Boolean(match && Number(match[1]) > Date.now() / 1000 &&
    timingSafeEqual(Buffer.from(match[2], 'hex'), sessionMac(jersey, match[1])));
}

async function database(operation, body) {
  const url = process.env.SUPABASE_URL?.trim();
  const secret = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !secret) throw new Error('Supabase configuration is missing');
  const result = await fetch(new URL('/rest/v1/rpc/' + operation, url), {
    method: 'POST',
    headers: { apikey: secret, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000)
  });
  if (!result.ok) {
    const detail = await result.text().catch(() => '');
    throw new Error(`Supabase HTTP ${result.status}: ${detail.slice(0, 120)}`);
  }
  return result.json();
}

function clean(value) {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
}

function validText(value, max) {
  return value.length <= max && Boolean(value.replace(/[\s\p{Cf}]/gu, '')) && !value.includes('\0');
}

export default async function handler(request, response) {
  let language = 'ko';
  const send = (status, body) => {
    response.statusCode = status;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.end(JSON.stringify(body));
  };
  const fail = (status, code) => send(status, { error: translate(language, code), code });
  const limited = () => {
    response.setHeader('Retry-After', '600');
    return fail(429, 'retry');
  };
  const missing = () => fail(404, 'missing');

  try {
    const query = new URL(request.url, 'https://localhost').searchParams;
    language = query.get('lang') === 'en' ? 'en' : 'ko';
    const jersey = query.get('j');
    if (request.method === 'GET') {
      if (!UUID.test(jersey ?? '')) return missing();
      const pageValue = query.get('page');
      const page = pageValue === null ? null : Number(pageValue);
      if (page !== null && (!Number.isInteger(page) || page < 1 || page > MAX_SLOT / 12)) {
        return fail(400, 'invalidPage');
      }
      const owner = canRead(jersey.toLowerCase(), request.headers['x-jersey-owner']);
      const board = await database('doran_jersey_board', {
        room_id: jersey, requested_page: page,
        can_read: owner
      });
      if (!board) return missing();
      if (!owner) {
        board.entries = board.entries.map((entry) => ({ ...entry, question: null, body: null }));
      }
      return send(200, board);
    }

    if (request.method !== 'POST') {
      response.setHeader('Allow', 'GET, POST');
      return fail(405, 'invalidMethod');
    }
    if (request.headers['sec-fetch-site'] === 'cross-site') {
      return fail(403, 'useJacketPage');
    }
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
      return fail(415, 'useJacketPage');
    }

    let payload;
    try {
      payload = typeof request.body === 'string' ? JSON.parse(request.body) : request.body;
    } catch {
      return fail(400, 'invalidInput');
    }

    const ip = (request.headers['x-forwarded-for'] ?? request.socket?.remoteAddress ?? 'unknown')
      .split(',')[0].trim();
    const rateKey = (scope) => createHmac('sha256', process.env.SUPABASE_SECRET_KEY?.trim())
      .update('doran-jersey:' + scope + ':' + ip).digest('hex');

    if (payload?.operation === 'create') {
      const name = clean(payload.name);
      const numberRaw = clean(payload.number);
      const number = /^\d{1,2}$/.test(numberRaw) ? numberRaw : '';
      const promptJson = number ? JSON.stringify({ number }) : '';
      if (!validText(name, 24)) return fail(400, 'nameLimit');
      if (!isFourCharacterPassword(payload.password)) return fail(400, 'fourCharacterPassword');
      const id = randomUUID();
      const salt = randomBytes(16).toString('hex');
      const hash = await passwordHash(payload.password, salt);
      const created = await database('doran_jersey_create', {
        room_id: id, room_name: name, room_prompt: promptJson, password_salt: salt, password_hash: hash.toString('hex'),
        rate_key: rateKey('create')
      });
      return created ? send(201, { jersey: id }) : limited();
    }

    if (!UUID.test(jersey ?? '')) return missing();
    const roomId = jersey.toLowerCase();
    if (payload?.operation === 'unlock') {
      if (!validPassword(payload.password)) return fail(401, 'checkPassword');
      const record = await database('doran_jersey_unlock', { room_id: roomId, rate_key: rateKey('unlock:' + roomId) });
      if (record.error === 'missing') return missing();
      if (record.error === 'rate') return limited();
      const hash = await passwordHash(payload.password, record.salt);
      if (!timingSafeEqual(hash, Buffer.from(record.hash, 'hex'))) {
        return fail(401, 'wrongPassword');
      }
      const expires = Math.floor(Date.now() / 1000) + 3600;
      return send(200, { token: expires + '.' + sessionMac(roomId, expires).toString('hex') });
    }
    const body = clean(payload?.body);
    const question = clean(payload?.question).slice(0, 60);
    const signature = clean(payload?.signature);
    const slot = payload?.slot;
    const key = payload?.key;
    if (payload?.operation !== 'write' || !validText(body, 100)) {
      return fail(400, 'noteLimit');
    }
    if (question.includes('\0')) return fail(400, 'invalidHint');
    if (!Object.hasOwn(players, signature)) return fail(400, 'signatureRequired');
    if (typeof key !== 'string' || !UUID.test(key) ||
        (slot !== null && (!Number.isInteger(slot) || slot < 1 || slot > MAX_SLOT))) {
      return fail(400, 'refreshAndRetry');
    }
    const result = await database('doran_jersey_write', {
      room_id: roomId, signer: signature, question_text: question, note_text: body, preferred_slot: slot, submission_key: key, rate_key: rateKey(roomId)
    });
    if (result.error === 'missing') return missing();
    if (result.error === 'taken') return fail(409, 'slotTaken');
    if (result.error === 'rate') return limited();
    return send(201, { slot: result.slot });
  } catch (error) {
    console.error('Doran jersey request failed', error.message);
    return fail(503, 'unavailable');
  }
}
