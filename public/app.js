import { isFourCharacterPassword, players } from '/players.js';

const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-';
const byId = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const jersey = params.get('j');

const createDialog = byId('create-dialog');
const dialog = byId('message-dialog');
const title = byId('dialog-title');
const picker = byId('signature-options');
const form = byId('message-form');
const unlockForm = byId('unlock-form');
const inbox = byId('inbox');
const readView = byId('read-view');
const panels = [picker, form, unlockForm, inbox, readView];

const message = byId('message');
const formError = byId('form-error');
const submit = byId('submit');
const read = byId('unlock');
const write = byId('write');
const previous = byId('previous');
const next = byId('next');
const share = byId('share');
const saveImage = byId('save-image');
const notice = byId('load-status');
const back = byId('sheet-back');
const toastEl = byId('toast');

let ownerToken;
let board;
let pickerChoice;
let selectedSlot = null;
let pending;
let sending = false;
let returnFocus;
let backAction;
let loadVersion = 0;
let toastTimer;

let inboxFilter = 'all';
let currentFilteredEntries = [];
let currentLetterIndex = 0;

// 미니 그림판 상태
const drawPad = byId('draw-pad');
let strokes = [];
let activeStroke = null;

function showToast(text) {
  clearTimeout(toastTimer);
  toastEl.textContent = text;
  toastEl.hidden = false;
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2200);
}

function parseBoardMeta(raw) {
  if (!raw) return { number: '' };
  try {
    const parsed = JSON.parse(raw);
    return { number: typeof parsed?.number === 'string' ? parsed.number : '' };
  } catch {
    return { number: '' };
  }
}

function setStatus(text, isError = false) {
  notice.textContent = text;
  notice.classList.toggle('error', isError);
}

function setBusy(button, busy) {
  button.disabled = busy;
  button.setAttribute('aria-busy', String(busy));
}

function showError(element, text) {
  element.textContent = text;
  element.hidden = !text;
}

function cleanText(v) {
  return String(v || '').replace(/\r\n?/g, '\n').trim();
}

function encodeStrokes(list) {
  if (!list.length) return '';
  const totalPts = list.reduce((s, st) => s + st.length, 0);
  const maxPts = 26;
  const step = totalPts > maxPts ? totalPts / maxPts : 1;

  const parts = [];
  for (const st of list) {
    if (!st.length) continue;
    const sampled = [];
    for (let i = 0; i < st.length; i += step) {
      sampled.push(st[Math.min(st.length - 1, Math.round(i))]);
    }
    const last = st[st.length - 1];
    if (sampled[sampled.length - 1] !== last) sampled.push(last);
    parts.push(sampled.map(([x, y]) => B64[Math.max(0, Math.min(63, x))] + B64[Math.max(0, Math.min(63, y))]).join(''));
  }
  const encoded = parts.filter(Boolean).join('.');
  return encoded ? `~${encoded}|` : '';
}

function decodeBody(raw) {
  if (typeof raw !== 'string') return { drawing: null, text: '' };
  if (raw.startsWith('~')) {
    const sep = raw.indexOf('|');
    if (sep !== -1) {
      const code = raw.slice(1, sep);
      const text = raw.slice(sep + 1);
      const drawing = code.split('.').map((seg) => {
        const pts = [];
        for (let i = 0; i + 1 < seg.length; i += 2) {
          const x = B64.indexOf(seg[i]);
          const y = B64.indexOf(seg[i + 1]);
          if (x >= 0 && y >= 0) pts.push([x, y]);
        }
        return pts;
      }).filter((pts) => pts.length > 0);
      return { drawing: drawing.length ? drawing : null, text };
    }
  }
  return { drawing: null, text: raw };
}

function drawStrokesOnCanvas(canvas, list) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!list || !list.length) return;
  ctx.strokeStyle = '#1f513b';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const sx = canvas.width / 63;
  const sy = canvas.height / 63;

  for (const pts of list) {
    if (!pts.length) continue;
    ctx.beginPath();
    ctx.moveTo(pts[0][0] * sx, pts[0][1] * sy);
    if (pts.length === 1) {
      ctx.lineTo(pts[0][0] * sx + 0.5, pts[0][1] * sy + 0.5);
    } else {
      for (let i = 1; i < pts.length - 1; i += 1) {
        const mx = ((pts[i][0] + pts[i + 1][0]) / 2) * sx;
        const my = ((pts[i][1] + pts[i + 1][1]) / 2) * sy;
        ctx.quadraticCurveTo(pts[i][0] * sx, pts[i][1] * sy, mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0] * sx, last[1] * sy);
    }
    ctx.stroke();
  }
}

function updateLengthCounter() {
  const prefix = encodeStrokes(strokes);
  const totalLen = prefix.length + cleanText(message.value).length;
  const el = byId('length');
  el.textContent = `${totalLen} / 100`;
  el.style.color = totalLen > 100 ? '#b43333' : '';
}

function initDrawPad() {
  const toNorm = (event) => {
    const rect = drawPad.getBoundingClientRect();
    const x = Math.round(((event.clientX - rect.left) / rect.width) * 63);
    const y = Math.round(((event.clientY - rect.top) / rect.height) * 63);
    return [Math.max(0, Math.min(63, x)), Math.max(0, Math.min(63, y))];
  };

  drawPad.addEventListener('pointerdown', (event) => {
    drawPad.setPointerCapture(event.pointerId);
    activeStroke = [toNorm(event)];
    strokes.push(activeStroke);
    drawStrokesOnCanvas(drawPad, strokes);
    updateLengthCounter();
  });

  drawPad.addEventListener('pointermove', (event) => {
    if (!activeStroke) return;
    const pt = toNorm(event);
    const prev = activeStroke[activeStroke.length - 1];
    if (!prev || Math.abs(prev[0] - pt[0]) + Math.abs(prev[1] - pt[1]) >= 2) {
      activeStroke.push(pt);
      drawStrokesOnCanvas(drawPad, strokes);
      updateLengthCounter();
    }
  });

  const endStroke = () => {
    activeStroke = null;
  };
  drawPad.addEventListener('pointerup', endStroke);
  drawPad.addEventListener('pointercancel', endStroke);

  byId('draw-clear').addEventListener('click', () => {
    strokes = [];
    activeStroke = null;
    drawStrokesOnCanvas(drawPad, strokes);
    updateLengthCounter();
  });
}

function autograph(code) {
  const img = document.createElement('img');
  img.src = players[code].asset;
  img.alt = '';
  img.className = 'autograph';
  return img;
}

function showPanel(panel, heading, previousStep) {
  title.textContent = heading;
  backAction = previousStep;
  back.hidden = !previousStep;
  panels.forEach((section) => { section.hidden = section !== panel; });
  showError(formError, '');
  showError(byId('unlock-error'), '');
  if (!dialog.open) {
    returnFocus = document.activeElement;
    dialog.showModal();
  }
  title.focus();
}

function closeDialog() {
  dialog.close();
  returnFocus?.focus();
}

function renderPicker() {
  picker.replaceChildren(...Object.entries(players).map(([code, player]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(pickerChoice === code));
    button.append(autograph(code), player.name);
    button.addEventListener('click', () => {
      pickerChoice = code;
      renderForm();
    });
    return button;
  }));
}

function renderForm() {
  const selectedEl = byId('selected-signature');
  selectedEl.replaceChildren(autograph(pickerChoice), `${players[pickerChoice].name} 사인`);
  showPanel(form, '사인 남기기', () => {
    renderPicker();
    showPanel(picker, '사인 고르기');
  });
  updateLengthCounter();
}

function renderBoard(data) {
  board = data;
  const meta = parseBoardMeta(data.prompt);
  document.title = `${data.name}의 2026 롤링페이퍼`;
  byId('board-title-text').textContent = `${data.name}의 재킷`;
  byId('name-patch').textContent = data.name;
  const numberPatch = byId('number-patch');
  if (meta.number) {
    numberPatch.textContent = meta.number;
    numberPatch.hidden = false;
  } else {
    numberPatch.hidden = true;
  }

  byId('board-count').textContent = `${data.entries.length}/12`;
  byId('board-number').textContent = `${data.page} / ${data.pages}`;
  byId('pager').hidden = data.pages <= 1;
  previous.disabled = data.page <= 1;
  next.disabled = data.page >= data.pages;
  read.textContent = data.owner ? '받은 편지 보기' : '편지 열기';
  saveImage.hidden = false;
  share.hidden = false;

  const bySlot = new Map(data.entries.map((entry) => [entry.slot, entry]));
  const startSlot = (data.page - 1) * 12 + 1;
  const slots = [];
  for (let slot = startSlot; slot < startSlot + 12; slot += 1) {
    const entry = bySlot.get(slot);
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'slot';
    if (entry?.signature && players[entry.signature]) {
      cell.classList.add('filled');
      cell.setAttribute('aria-label', `${players[entry.signature].name} 사인`);
      cell.append(autograph(entry.signature));
      cell.addEventListener('click', () => {
        if (board.owner) {
          openLetterBySlot(entry.slot);
        } else {
          showToast(`${players[entry.signature].name} 사인이 붙어 있어요`);
        }
      });
    } else if (entry?.hidden) {
      cell.classList.add('hidden-slot');
      cell.disabled = true;
    } else {
      cell.classList.add('empty');
      cell.setAttribute('aria-label', `${slot}번 자리에 사인 남기기`);
      const plus = document.createElement('span');
      plus.className = 'slot-plus';
      plus.textContent = '+';
      cell.append(plus);
      cell.addEventListener('click', () => {
        selectedSlot = slot;
        openWritePicker();
      });
    }
    slots.push(cell);
  }
  byId('slots').replaceChildren(...slots);
}

function openWritePicker() {
  pickerChoice = null;
  strokes = [];
  activeStroke = null;
  drawStrokesOnCanvas(drawPad, strokes);
  byId('composer-from').value = '';
  message.value = '';
  pending = crypto.randomUUID();
  renderPicker();
  showPanel(picker, '사인 고르기');
}

function openInbox() {
  const entries = board.entries.filter((e) => !e.hidden);
  byId('inbox-stats').textContent = entries.length ? `총 ${entries.length}개` : '아직 도착한 편지가 없어요';

  const filtersEl = byId('inbox-filters');
  filtersEl.replaceChildren();
  const filterItems = [{ key: 'all', label: `전체 (${entries.length})` }];
  for (const [code, player] of Object.entries(players)) {
    const cnt = entries.filter((e) => e.signature === code).length;
    if (cnt > 0) filterItems.push({ key: code, label: `${player.name} (${cnt})` });
  }
  if (!filterItems.some((f) => f.key === inboxFilter)) inboxFilter = 'all';

  filterItems.forEach((f) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'filter-pill' + (inboxFilter === f.key ? ' active' : '');
    btn.textContent = f.label;
    btn.addEventListener('click', () => {
      inboxFilter = f.key;
      openInbox();
    });
    filtersEl.append(btn);
  });

  currentFilteredEntries = inboxFilter === 'all' ? entries : entries.filter((e) => e.signature === inboxFilter);
  const listEl = byId('inbox-list');
  listEl.replaceChildren();
  if (!currentFilteredEntries.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-message';
    empty.textContent = '아직 도착한 편지가 없어요.';
    listEl.append(empty);
  } else {
    currentFilteredEntries.forEach((entry, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'inbox-item';
      const decoded = decodeBody(entry.body);
      const textWrap = document.createElement('div');
      textWrap.className = 'inbox-item-text';
      const head = document.createElement('span');
      head.className = 'inbox-item-title';
      head.textContent = entry.question ? `From. ${entry.question}` : players[entry.signature].name;
      const preview = document.createElement('span');
      preview.className = 'inbox-item-preview';
      preview.textContent = decoded.text || (decoded.drawing ? '(손그림)' : '');
      textWrap.append(head, preview);
      btn.append(textWrap, autograph(entry.signature));
      btn.addEventListener('click', () => {
        currentLetterIndex = idx;
        openLetterView();
      });
      listEl.append(btn);
    });
  }
  showPanel(inbox, '받은 편지');
}

function openLetterBySlot(slot) {
  inboxFilter = 'all';
  currentFilteredEntries = board.entries.filter((e) => !e.hidden);
  const idx = currentFilteredEntries.findIndex((e) => e.slot === slot);
  currentLetterIndex = idx >= 0 ? idx : 0;
  openLetterView();
}

function openLetterView() {
  const entry = currentFilteredEntries[currentLetterIndex];
  if (!entry) return;
  const decoded = decodeBody(entry.body);

  const head = byId('letter-head');
  head.replaceChildren();
  const fromSpan = document.createElement('span');
  fromSpan.textContent = entry.question ? `From. ${entry.question}` : `${players[entry.signature].name} 사인`;
  head.append(fromSpan, autograph(entry.signature));

  const drawingEl = byId('letter-drawing');
  if (decoded.drawing) {
    drawingEl.hidden = false;
    drawStrokesOnCanvas(drawingEl, decoded.drawing);
  } else {
    drawingEl.hidden = true;
  }

  byId('read-message').textContent = decoded.text;
  byId('prev-letter').disabled = currentLetterIndex <= 0;
  byId('next-letter').disabled = currentLetterIndex >= currentFilteredEntries.length - 1;
  byId('read-pos').textContent = `${currentLetterIndex + 1} / ${currentFilteredEntries.length}`;
  showPanel(readView, '편지 보기', openInbox);
}

async function downloadJacketImage() {
  if (!board) return;
  setBusy(saveImage, true);
  try {
    const loadImg = (src) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
    const jacketImg = await loadImg('/assets/jacket-illustration.webp');
    const canvas = document.createElement('canvas');
    const W = 1200;
    const H = 1040;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#1f513b';
    ctx.font = '700 22px Pretendard, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`2026 · ${board.name}`, W / 2, 54);

    const jW = 1040;
    const jH = Math.round((jacketImg.height / jacketImg.width) * jW);
    const jX = (W - jW) / 2;
    const jY = 86;
    ctx.drawImage(jacketImg, jX, jY, jW, jH);

    const meta = parseBoardMeta(board.prompt);
    ctx.fillStyle = '#1f513b';
    ctx.font = '800 32px Pretendard, sans-serif';
    ctx.fillText(board.name, W / 2, jY + jH * 0.28);
    if (meta.number) {
      ctx.fillStyle = '#1f513b';
      ctx.font = '850 56px Pretendard, sans-serif';
      ctx.fillText(meta.number, W / 2, jY + jH * 0.355);
    }

    const bySlot = new Map(board.entries.map((e) => [e.slot, e]));
    const startSlot = (board.page - 1) * 12 + 1;
    const gridX = jX + jW * 0.27;
    const gridY = jY + jH * 0.46;
    const gridW = jW * 0.46;
    const gridH = jH * 0.37;
    const cellW = gridW / 3;
    const cellH = gridH / 4;

    const loadedSigns = new Map();
    for (const [code, player] of Object.entries(players)) {
      loadedSigns.set(code, await loadImg(player.asset));
    }

    for (let i = 0; i < 12; i += 1) {
      const slot = startSlot + i;
      const entry = bySlot.get(slot);
      if (!entry || entry.hidden || !loadedSigns.has(entry.signature)) continue;
      const col = i % 3;
      const row = Math.floor(i / 3);
      const cx = gridX + col * cellW + cellW / 2;
      const cy = gridY + row * cellH + cellH / 2;
      const signImg = loadedSigns.get(entry.signature);
      const sW = cellW * 0.78;
      const sH = Math.min(cellH * 0.72, (signImg.height / signImg.width) * sW);
      ctx.drawImage(signImg, cx - sW / 2, cy - sH / 2, sW, sH);
    }

    ctx.fillStyle = '#6f7774';
    ctx.font = '600 18px Pretendard, sans-serif';
    ctx.fillText(`사인 ${board.entries.length}/12 · 2026 롤링페이퍼`, W / 2, H - 36);

    const a = document.createElement('a');
    a.download = `${board.name}-재킷.png`;
    a.href = canvas.toDataURL('image/png');
    a.click();
    showToast('이미지로 저장했어요');
  } catch {
    showToast('저장에 실패했어요');
  } finally {
    setBusy(saveImage, false);
  }
}

async function api(method, payload, requestedPage) {
  const query = new URLSearchParams();
  if (jersey) query.set('j', jersey);
  if (requestedPage != null) query.set('page', String(requestedPage));
  const response = await fetch('/api/messages?' + query.toString(), {
    method,
    headers: {
      ...(ownerToken ? { 'x-jersey-owner': ownerToken } : {}),
      ...(payload ? { 'Content-Type': 'application/json' } : {})
    },
    ...(payload ? { body: JSON.stringify(payload) } : {})
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(data.error || '잠시 후 다시 시도해 주세요.'), { status: response.status });
  }
  return data;
}

async function load(requestedPage) {
  const version = ++loadVersion;
  write.disabled = true;
  read.disabled = true;
  previous.disabled = true;
  next.disabled = true;
  setStatus('재킷을 불러오는 중…');
  try {
    const data = await api('GET', undefined, requestedPage);
    if (version !== loadVersion) return;
    renderBoard(data);
    setStatus('');
    write.disabled = false;
    read.disabled = false;
  } catch (error) {
    if (version !== loadVersion) return;
    setStatus(error.message, true);
    if (error.status !== 404) {
      write.disabled = false;
      read.disabled = false;
    }
  }
}

if (!jersey) {
  byId('top').hidden = true;
  byId('start').hidden = false;
  byId('board').hidden = true;

  byId('create-open').addEventListener('click', () => {
    returnFocus = document.activeElement;
    showError(byId('create-error'), '');
    createDialog.showModal();
    byId('create-title').focus();
  });
  byId('create-close').addEventListener('click', () => createDialog.close());

  byId('create-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorEl = byId('create-error');
    const name = cleanText(byId('jersey-name').value);
    const number = cleanText(byId('jersey-number').value).replace(/\D/g, '').slice(0, 2);
    const password = byId('create-password').value;

    if (!name) return showError(errorEl, '등판 이름을 적어 주세요.');
    if (!isFourCharacterPassword(password)) {
      return showError(errorEl, '비밀번호를 4글자로 입력해 주세요.');
    }

    const btn = byId('create-submit');
    setBusy(btn, true);
    showError(errorEl, '');
    try {
      const created = await api('POST', { operation: 'create', name, number, password });
      location.search = '?j=' + encodeURIComponent(created.jersey);
    } catch (err) {
      showError(errorEl, err.message);
      setBusy(btn, false);
    }
  });
} else {
  byId('top').hidden = false;
  byId('start').hidden = true;
  byId('board').hidden = false;
  initDrawPad();
  message.addEventListener('input', updateLengthCounter);

  previous.addEventListener('click', () => { if (board?.page > 1) load(board.page - 1); });
  next.addEventListener('click', () => { if (board && board.page < board.pages) load(board.page + 1); });
  saveImage.addEventListener('click', downloadJacketImage);
  share.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      showToast('링크를 복사했어요');
    } catch {
      showToast('주소창의 링크를 복사해 주세요');
    }
  });

  write.addEventListener('click', () => {
    selectedSlot = null;
    openWritePicker();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    const prefix = encodeStrokes(strokes);
    const text = cleanText(message.value);
    const combined = prefix + text;
    if (!combined || combined.length > 100) {
      return showError(formError, combined.length > 100 ? '그림과 글 합계는 100자 이내여야 해요.' : '한마디나 손그림을 남겨 주세요.');
    }
    sending = true;
    setBusy(submit, true);
    showError(formError, '');
    try {
      await api('POST', {
        operation: 'write',
        signature: pickerChoice,
        question: cleanText(byId('composer-from').value).slice(0, 60),
        body: combined,
        slot: selectedSlot,
        key: pending
      });
      pending = null;
      closeDialog();
      showToast('사인을 남겼어요');
      load(board?.page);
    } catch (err) {
      showError(formError, err.message);
    } finally {
      sending = false;
      setBusy(submit, false);
    }
  });

  read.addEventListener('click', () => {
    if (board?.owner) return openInbox();
    showPanel(unlockForm, '편지 열기');
    byId('owner-password').focus();
  });

  unlockForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorEl = byId('unlock-error');
    const btn = unlockForm.querySelector('button[type="submit"]');
    setBusy(btn, true);
    showError(errorEl, '');
    try {
      const data = await api('POST', { operation: 'unlock', password: byId('owner-password').value });
      ownerToken = data.token;
      byId('owner-password').value = '';
      await load(board?.page);
      openInbox();
    } catch (err) {
      showError(errorEl, err.message);
    } finally {
      setBusy(btn, false);
    }
  });

  byId('prev-letter').addEventListener('click', () => {
    if (currentLetterIndex > 0) {
      currentLetterIndex -= 1;
      openLetterView();
    }
  });
  byId('next-letter').addEventListener('click', () => {
    if (currentLetterIndex < currentFilteredEntries.length - 1) {
      currentLetterIndex += 1;
      openLetterView();
    }
  });

  byId('close').addEventListener('click', closeDialog);
  back.addEventListener('click', () => backAction?.());
  dialog.addEventListener('close', () => returnFocus?.focus());

  load();
}
