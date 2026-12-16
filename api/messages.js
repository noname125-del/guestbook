import { isFourCharacterPassword, players } from '../public/players.js';
import { createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OWNER_TOKEN = /^(\d{10})\.([a-f0-9]{64})$/;
const MAX_SLOT = 2147483640;
const derive = promisify(scrypt);
const passwordHash = (password, salt) => derive(password, Buffer.from(salt, 'hex'), 64);
const sessionMac = (jersey, expires) => createHmac('sha256', process.env.SUPABASE_SECRET_KEY)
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
  const send = (status, body) => {
    response.statusCode = status;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.end(JSON.stringify(body));
  };
  const limited = () => {
    response.setHeader('Retry-After', '600');
    return send(429, { error: '잠시 후 다시 시도해 주세요.' });
  };
  const missing = () => send(404, { error: '이 링크의 유니폼을 찾을 수 없어요.' });

  try {
    const query = new URL(request.url, 'https://localhost').searchParams;
    const jersey = query.get('j');
    if (request.method === 'GET') {
      if (!UUID.test(jersey ?? '')) return missing();
      const pageValue = query.get('page');
      const page = pageValue === null ? null : Number(pageValue);
      if (page !== null && (!Number.isInteger(page) || page < 1 || page > MAX_SLOT / 12)) {
        return send(400, { error: '유효하지 않은 페이지 번호예요.' });
      }
      const ownerToken = request.headers['x-jersey-owner'];
      const isOwner = canRead(jersey, ownerToken);
      const board = await database('doran_jersey_board', {
        room_id: jersey, requested_page: page,
        can_read: isOwner
      });
      if (!board) return missing();
      if (!isOwner && board.prompt) {
        try {
          const parsed = JSON.parse(board.prompt);
          if (parsed && Array.isArray(parsed.questions)) {
            parsed.questions = parsed.questions.map((item) => ({
              q: item.q,
              options: item.options
            }));
            board.prompt = JSON.stringify(parsed);
          }
        } catch { /* keep as-is */ }
      }
      return send(200, board);
    }

    if (request.method !== 'POST') {
      response.setHeader('Allow', 'GET, POST');
      return send(405, { error: '지원하지 않는 요청이에요.' });
    }
    if (request.headers['sec-fetch-site'] === 'cross-site') {
      return send(403, { error: '유니폼 페이지에서 남겨 주세요.' });
    }
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
      return send(415, { error: '유니폼 페이지에서 남겨 주세요.' });
    }

    let payload;
    try {
      payload = typeof request.body === 'string' ? JSON.parse(request.body) : request.body;
    } catch {
      return send(400, { error: '입력한 글을 다시 확인해 주세요.' });
    }

    const ip = (request.headers['x-forwarded-for'] ?? request.socket?.remoteAddress ?? 'unknown')
      .split(',')[0].trim();
    const rateKey = (scope) => createHmac('sha256', process.env.SUPABASE_SECRET_KEY)
      .update('doran-jersey:' + scope + ':' + ip).digest('hex');

    if (payload?.operation === 'create') {
      const name = clean(payload.name);
      const numberRaw = clean(payload.number);
      const number = /^\d{1,2}$/.test(numberRaw) ? numberRaw : '';
      const rawQuestions = Array.isArray(payload.questions) ? payload.questions : [];
      if (rawQuestions.length !== 10) {
        return send(400, { error: '연말고사 문제를 10개 모두 입력해 주세요.' });
      }
      const questions = [];
      for (let i = 0; i < rawQuestions.length; i += 1) {
        const item = rawQuestions[i] || {};
        const q = clean(item.q);
        const options = Array.isArray(item.options)
          ? item.options.map((o) => clean(o)).filter((o) => o.length > 0 && o.length <= 28 && !o.includes('\0')).slice(0, 4)
          : [];
        const a = Number(item.a);
        if (!validText(q, 60) || options.length < 2 || !Number.isInteger(a) || a < 0 || a >= options.length) {
          return send(400, { error: `${i + 1}번 문제의 질문, 보기(2~4개), 정답을 확인해 주세요.` });
        }
        questions.push({ q, options, a });
      }
      const promptJson = JSON.stringify({ number, questions });
      if (!validText(name, 24)) return send(400, { error: '이름을 1~24자로 적어 주세요.' });
      if (promptJson.length > 8000) return send(400, { error: '문제 내용이 너무 길어요. 조금 줄여 주세요.' });
      if (!isFourCharacterPassword(payload.password)) return send(400, { error: '비밀번호를 4글자로 입력해 주세요.' });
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
    if (payload?.operation === 'unlock') {
      if (!validPassword(payload.password)) return send(401, { error: '비밀번호를 확인해 주세요.' });
      const record = await database('doran_jersey_unlock', { room_id: jersey, rate_key: rateKey('unlock:' + jersey) });
      if (record.error === 'missing') return missing();
      if (record.error === 'rate') return limited();
      const hash = await passwordHash(payload.password, record.salt);
      if (!timingSafeEqual(hash, Buffer.from(record.hash, 'hex'))) {
        return send(401, { error: '비밀번호가 맞지 않아요.' });
      }
      const expires = Math.floor(Date.now() / 1000) + 3600;
      return send(200, { token: expires + '.' + sessionMac(jersey, expires).toString('hex') });
    }
    const nickname = clean(payload?.nickname).replace(/\|/g, '');
    const note = clean(payload?.note).slice(0, 120);
    const answers = Array.isArray(payload?.answers) ? payload.answers : [];
    const signature = clean(payload?.signature);
    const slot = payload?.slot;
    const key = payload?.key;
    if (payload?.operation !== 'write' || !validText(nickname, 16)) {
      return send(400, { error: '이름(닉네임)을 1~16자로 적어 주세요.' });
    }
    if (answers.length !== 10 || answers.some((a) => !Number.isInteger(a) || a < 0 || a > 3)) {
      return send(400, { error: '10문제를 모두 선택해 주세요.' });
    }
    if (!Object.hasOwn(players, signature)) return send(400, { error: '사인을 골라 주세요.' });
    if (typeof key !== 'string' || !UUID.test(key) ||
        (slot !== null && (!Number.isInteger(slot) || slot < 1 || slot > MAX_SLOT))) {
      return send(400, { error: '새로고침한 뒤 다시 제출해 주세요.' });
    }
    const boardData = await database('doran_jersey_board', {
      room_id: jersey, requested_page: 1, can_read: false
    });
    if (!boardData) return missing();
    let quizQuestions = [];
    try {
      const parsed = JSON.parse(boardData.prompt || '{}');
      quizQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
    } catch {
      quizQuestions = [];
    }
    if (quizQuestions.length !== 10) {
      return send(400, { error: '시험지 데이터를 읽을 수 없어요.' });
    }
    const results = quizQuestions.map((item, idx) => answers[idx] === item.a);
    const correct = results.filter(Boolean).length;
    const score = correct * 10;
    const questionSummary = nickname.slice(0, 60);
    const bodyJson = JSON.stringify({ answers, note, score });
    if (bodyJson.length > 1000) {
      return send(400, { error: '한마디가 너무 길어요. 조금 줄여 주세요.' });
    }
    const result = await database('doran_jersey_write', {
      room_id: jersey, signer: signature, question_text: questionSummary, note_text: bodyJson, preferred_slot: slot, submission_key: key, rate_key: rateKey(jersey)
    });
    if (result.error === 'missing') return missing();
    if (result.error === 'taken') return send(409, { error: '이미 사용 중인 자리예요.' });
    if (result.error === 'rate') return limited();
    return send(201, { slot: result.slot, score, correct, total: 10, results });
  } catch (error) {
    console.error('Doran jersey request failed', error.message);
    return send(503, { error: '지금은 유니폼에 연결할 수 없어요. 잠시 뒤 다시 시도해 주세요.' });
  }
}
