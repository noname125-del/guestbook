import { isFourCharacterPassword, players } from '/players.js';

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
let selectedQuestion = '';
let createPrompts = [];
let pending;
let sending = false;
let returnFocus;
let backAction;
let loadVersion = 0;
let toastTimer;

let inboxFilter = 'all';
let currentFilteredEntries = [];
let currentLetterIndex = 0;

function showToast(text) {
  clearTimeout(toastTimer);
  toastEl.textContent = text;
  toastEl.hidden = false;
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 2400);
}

function playerName(signature) {
  return Object.hasOwn(players, signature) ? players[signature].name : signature;
}

function signatureMark(signature) {
  const asset = Object.hasOwn(players, signature) ? players[signature].asset : null;
  if (!asset) {
    const label = document.createElement('span');
    label.textContent = playerName(signature);
    return label;
  }
  const image = document.createElement('img');
  image.src = asset;
  image.alt = '';
  image.className = 'autograph';
  return image;
}

async function request(options = {}, page) {
  const query = new URLSearchParams();
  if (jersey) query.set('j', jersey);
  if (page) query.set('page', page);
  const headers = new Headers(options.headers);
  if (ownerToken) headers.set('X-Jersey-Owner', ownerToken);
  const response = await fetch('/api/messages?' + query, { ...options, headers, cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

function post(operation, data) {
  return request({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...data, operation })
  });
}

function parsePrompts(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter((q) => typeof q === 'string' && q.trim());
  } catch {
    if (typeof raw === 'string' && raw.trim()) return [raw.trim()];
  }
  return [];
}

function renderRosterBar(entries) {
  const bar = byId('roster-bar');
  const collected = new Set(entries.filter((e) => !e.hidden).map((e) => e.signature));
  bar.replaceChildren();
  for (const [key, player] of Object.entries(players)) {
    const pill = document.createElement('span');
    pill.className = 'roster-pill' + (collected.has(key) ? ' collected' : '');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.setAttribute('aria-hidden', 'true');
    pill.append(dot, document.createTextNode(player.name));
    bar.append(pill);
  }
  bar.hidden = false;
}

function renderBoard(value) {
  board = value;
  document.title = board.name + ' · Dplus KIA 사인 재킷';
  document.querySelector('h1').textContent = board.name;

  const patch = byId('name-patch');
  patch.textContent = board.name;
  patch.classList.toggle('long', Array.from(board.name).length > 10);

  const visibleEntries = board.entries.filter((entry) => !entry.hidden);
  byId('board-meta').hidden = false;
  byId('board-title-text').textContent = board.name;
  byId('board-count').textContent = `사인 ${visibleEntries.length} / 12`;

  const prompts = parsePrompts(board.prompt);
  const qStrip = byId('question-strip');
  const qChips = byId('board-questions');
  qChips.replaceChildren();
  if (prompts.length) {
    for (const q of prompts) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'q-chip';
      chip.textContent = q;
      chip.addEventListener('click', () => {
        selectedQuestion = q;
        showPicker(chip, null);
      });
      qChips.append(chip);
    }
    qStrip.hidden = false;
  } else {
    qStrip.hidden = true;
  }

  byId('pager').hidden = board.pages < 2;
  byId('board-number').textContent = `${board.page} / ${board.pages}`;
  previous.disabled = board.page <= 1;
  next.disabled = board.page >= board.pages;

  write.disabled = false;
  read.disabled = false;
  read.textContent = board.owner ? '받은 편지 보기' : '편지 열기';
  share.hidden = false;
  saveImage.hidden = false;
  byId('helper-hint').hidden = visibleEntries.length >= 12;

  renderRosterBar(visibleEntries);

  const notes = new Map(board.entries.map((entry) => [entry.slot, entry]));
  const slots = byId('slots');
  slots.replaceChildren();

  for (let index = 1; index <= 12; index++) {
    const slotNumber = (board.page - 1) * 12 + index;
    const entry = notes.get(slotNumber);

    if (!entry || entry.hidden) {
      const emptyBtn = document.createElement('button');
      emptyBtn.type = 'button';
      emptyBtn.className = 'slot slot-empty';
      emptyBtn.textContent = '+';
      emptyBtn.setAttribute('aria-label', `${index}번 자리에 사인 남기기`);
      emptyBtn.addEventListener('click', () => showPicker(emptyBtn, slotNumber));
      slots.append(emptyBtn);
      continue;
    }

    const mark = document.createElement(board.owner ? 'button' : 'span');
    mark.className = 'slot';
    mark.append(signatureMark(entry.signature));

    if (board.owner) {
      mark.type = 'button';
      mark.setAttribute('aria-label', `${playerName(entry.signature)} 사인 편지 읽기`);
      mark.addEventListener('click', () => {
        const list = board.entries.filter((e) => !e.hidden && e.body !== null);
        const idx = list.findIndex((e) => e.slot === entry.slot);
        currentFilteredEntries = list;
        currentLetterIndex = Math.max(0, idx);
        showLetter(entry, mark);
      });
    } else {
      mark.setAttribute('role', 'img');
      mark.setAttribute('aria-label', `${playerName(entry.signature)} 사인`);
    }
    slots.append(mark);
  }
}

async function load(page, feedback = '') {
  const sequence = ++loadVersion;
  notice.textContent = board ? '' : '재킷을 불러오는 중…';
  try {
    const value = await request({}, page);
    if (sequence === loadVersion) {
      renderBoard(value);
      notice.textContent = '';
      if (feedback) showToast(feedback);
    }
  } catch (error) {
    if (sequence !== loadVersion) return;
    notice.textContent = error.status === 404 ? '이 링크의 재킷을 찾을 수 없어요.' : '재킷을 불러오지 못했어요.';
    if (error.status !== 404) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'text-action';
      retry.textContent = '다시 불러오기';
      retry.addEventListener('click', () => load(page, feedback));
      notice.append(' ', retry);
    }
  }
}

function showPanel(panel, label, opener, previousPanel) {
  if (!dialog.open) {
    returnFocus = opener;
    dialog.showModal();
  }
  for (const candidate of panels) candidate.hidden = candidate !== panel;
  title.textContent = label;
  backAction = previousPanel;
  back.hidden = !backAction;
  title.focus();
}

function showPicker(opener = write, preferredSlot = null) {
  selectedSlot = preferredSlot;
  for (const option of picker.children) {
    option.setAttribute('aria-pressed', String(option.dataset.choice === pickerChoice));
  }
  showPanel(picker, '선수 사인 고르기', opener);
}

function renderComposerQuestions() {
  const prompts = parsePrompts(board?.prompt);
  const wrap = byId('composer-question-wrap');
  const list = byId('composer-q-list');
  list.replaceChildren();
  if (!prompts.length) {
    selectedQuestion = '';
    wrap.hidden = true;
    return;
  }
  const choices = [...prompts, '자유 한마디'];
  if (!selectedQuestion || !choices.includes(selectedQuestion)) {
    selectedQuestion = prompts[0];
  }
  for (const label of choices) {
    const qVal = label === '자유 한마디' ? '' : label;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'composer-q-btn' + (selectedQuestion === qVal ? ' active' : '');
    btn.textContent = label;
    btn.addEventListener('click', () => {
      selectedQuestion = qVal;
      for (const child of list.children) {
        child.classList.toggle('active', child === btn);
      }
    });
    list.append(btn);
  }
  wrap.hidden = false;
}

function showComposer(choice) {
  pickerChoice = choice;
  formError.hidden = true;
  byId('selected-signature').replaceChildren(
    signatureMark(choice),
    document.createTextNode(playerName(choice) + ' 사인')
  );
  renderComposerQuestions();
  showPanel(form, '편지 쓰기', write, () => showPicker(write, selectedSlot));
}

for (const [choice, player] of Object.entries(players)) {
  const option = document.createElement('button');
  option.type = 'button';
  option.dataset.choice = choice;
  option.append(signatureMark(choice), document.createTextNode(player.name));
  option.addEventListener('click', () => showComposer(choice));
  picker.append(option);
}

function renderInboxList() {
  const allEntries = board.entries.filter((entry) => !entry.hidden && entry.body !== null);
  const filtered = inboxFilter === 'all'
    ? allEntries
    : allEntries.filter((entry) => entry.signature === inboxFilter);

  currentFilteredEntries = filtered;
  const listEl = byId('inbox-list');
  listEl.replaceChildren();

  for (let i = 0; i < filtered.length; i++) {
    const entry = filtered[i];
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'inbox-item';

    const textWrap = document.createElement('div');
    textWrap.className = 'inbox-item-text';

    const titleLine = document.createElement('span');
    titleLine.className = 'inbox-item-title';
    titleLine.textContent = entry.question
      ? `${playerName(entry.signature)} · ${entry.question}`
      : `${playerName(entry.signature)} 사인`;

    const previewLine = document.createElement('span');
    previewLine.className = 'inbox-item-preview';
    previewLine.textContent = entry.body;

    textWrap.append(titleLine, previewLine);
    button.append(textWrap, signatureMark(entry.signature));
    button.addEventListener('click', () => {
      currentLetterIndex = i;
      showLetter(entry, read, showInbox);
    });
    listEl.append(button);
  }

  if (!filtered.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-message';
    empty.textContent = '해당 조건의 편지가 아직 없어요.';
    listEl.append(empty);
  }
}

function showInbox() {
  const allEntries = board.entries.filter((entry) => !entry.hidden && entry.body !== null);
  const collectedCount = new Set(allEntries.map((e) => e.signature)).size;

  const statsEl = byId('inbox-stats');
  statsEl.replaceChildren();
  const stats = [
    { label: '받은 편지', value: `${allEntries.length}개` },
    { label: '모은 사인', value: `${collectedCount} / ${Object.keys(players).length}` },
    { label: '재킷 페이지', value: `${board.page} / ${board.pages}` }
  ];
  for (const stat of stats) {
    const tile = document.createElement('div');
    tile.className = 'stat-tile';
    const lbl = document.createElement('span');
    lbl.className = 'stat-label';
    lbl.textContent = stat.label;
    const val = document.createElement('span');
    val.className = 'stat-value';
    val.textContent = stat.value;
    tile.append(lbl, val);
    statsEl.append(tile);
  }

  const filtersEl = byId('inbox-filters');
  filtersEl.replaceChildren();
  const filterItems = [{ key: 'all', label: `전체 (${allEntries.length})` }];
  for (const [key, player] of Object.entries(players)) {
    const count = allEntries.filter((e) => e.signature === key).length;
    if (count > 0) filterItems.push({ key, label: `${player.name} (${count})` });
  }
  if (!filterItems.some((f) => f.key === inboxFilter)) inboxFilter = 'all';

  for (const item of filterItems) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'filter-pill' + (inboxFilter === item.key ? ' active' : '');
    pill.textContent = item.label;
    pill.setAttribute('role', 'tab');
    pill.setAttribute('aria-selected', String(inboxFilter === item.key));
    pill.addEventListener('click', () => {
      inboxFilter = item.key;
      for (const child of filtersEl.children) {
        child.classList.toggle('active', child === pill);
        child.setAttribute('aria-selected', String(child === pill));
      }
      renderInboxList();
    });
    filtersEl.append(pill);
  }

  renderInboxList();
  showPanel(inbox, '받은 편지함', read);
}

function showLetter(entry, opener, previousPanel) {
  const head = byId('letter-head');
  head.replaceChildren(
    document.createTextNode(`${playerName(entry.signature)} 사인`),
    signatureMark(entry.signature)
  );
  const readMsg = byId('read-message');
  const existingTag = document.querySelector('#read-view .letter-question-tag');
  if (existingTag) existingTag.remove();
  if (entry.question) {
    const qTag = document.createElement('span');
    qTag.className = 'letter-question-tag';
    qTag.textContent = `Q. ${entry.question}`;
    readMsg.before(qTag);
  }
  readMsg.textContent = entry.body ?? '';

  const total = currentFilteredEntries.length;
  byId('letter-pos').textContent = total > 0 ? `${currentLetterIndex + 1} / ${total}` : '';
  byId('letter-prev').disabled = currentLetterIndex <= 0;
  byId('letter-next').disabled = currentLetterIndex >= total - 1;

  showPanel(readView, '편지 읽기', opener, previousPanel);
}

byId('letter-prev').addEventListener('click', () => {
  if (currentLetterIndex > 0) {
    currentLetterIndex--;
    showLetter(currentFilteredEntries[currentLetterIndex], read, showInbox);
  }
});

byId('letter-next').addEventListener('click', () => {
  if (currentLetterIndex < currentFilteredEntries.length - 1) {
    currentLetterIndex++;
    showLetter(currentFilteredEntries[currentLetterIndex], read, showInbox);
  }
});

function setSending(button, active) {
  sending = active;
  button.disabled = active;
  button.setAttribute('aria-busy', String(active));
  byId('close').disabled = active;
  back.disabled = active;
}

byId('close').addEventListener('click', () => dialog.close());
back.addEventListener('click', () => backAction?.());
dialog.addEventListener('cancel', (event) => { if (sending) event.preventDefault(); });
dialog.addEventListener('close', () => (returnFocus?.isConnected ? returnFocus : write).focus());

write.addEventListener('click', () => {
  selectedQuestion = '';
  showPicker(write, null);
});
previous.addEventListener('click', () => load(board.page - 1));
next.addEventListener('click', () => load(board.page + 1));

function resizeCount() {
  byId('length').textContent = message.value.length + ' / 100';
}
message.addEventListener('input', resizeCount);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (sending) return;
  const body = message.value.trim();
  if (!body || !pickerChoice) {
    formError.textContent = '편지 내용을 입력해 주세요.';
    formError.hidden = false;
    message.focus();
    return;
  }

  if (pending?.body !== body || pending.signature !== pickerChoice || pending.slot !== selectedSlot || pending.question !== selectedQuestion) {
    const used = new Set(board.entries.map((entry) => entry.slot));
    const slot = selectedSlot && !used.has(selectedSlot)
      ? selectedSlot
      : Array.from({ length: 12 }, (_, index) => (board.page - 1) * 12 + index + 1)
          .find((number) => !used.has(number)) ?? null;
    pending = { body, question: selectedQuestion, signature: pickerChoice, slot, key: crypto.randomUUID() };
  }

  setSending(submit, true);
  message.readOnly = true;
  formError.hidden = true;
  try {
    const saved = await post('write', pending);
    pickerChoice = undefined;
    selectedSlot = null;
    pending = undefined;
    form.reset();
    resizeCount();
    dialog.close();
    await load(Math.ceil(saved.slot / 12), '사인과 편지를 남겼어요.');
  } catch (error) {
    if (error.status === 409 && pending.slot !== null) {
      pending = { ...pending, slot: null, key: crypto.randomUUID() };
      selectedSlot = null;
      formError.textContent = '그 자리가 먼저 채워졌어요. 다시 누르면 빈자리에 남겨요.';
    } else {
      formError.textContent = error.status ? error.message : '연결이 끊겼어요. 잠시 뒤 다시 눌러 주세요.';
    }
    formError.hidden = false;
  } finally {
    setSending(submit, false);
    message.readOnly = false;
    if (dialog.open) submit.focus();
  }
});

read.addEventListener('click', () => {
  if (board.owner) {
    showInbox();
    return;
  }
  unlockForm.reset();
  byId('unlock-error').hidden = true;
  showPanel(unlockForm, '편지 열기', read);
});

unlockForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (sending) return;
  const button = unlockForm.querySelector('button');
  const errorBox = byId('unlock-error');
  const password = byId('owner-password');
  setSending(button, true);
  errorBox.hidden = true;
  try {
    const auth = await post('unlock', { password: password.value });
    ownerToken = auth.token;
    const value = await request({}, board.page);
    renderBoard(value);
    password.value = '';
    showInbox();
  } catch (error) {
    errorBox.textContent = error.status ? error.message : '잠시 뒤 다시 시도해 주세요.';
    errorBox.hidden = false;
    password.focus();
  } finally {
    setSending(button, false);
  }
});

share.addEventListener('click', async () => {
  const url = new URL('/', location.origin);
  url.searchParams.set('j', jersey);
  try {
    await navigator.clipboard.writeText(url.href);
    showToast('링크를 복사했어요.');
  } catch {
    window.prompt('링크 복사', url.href);
  }
});

function loadImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

saveImage.addEventListener('click', async () => {
  if (!board) return;
  saveImage.disabled = true;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 960;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const jacketImg = await loadImg('/assets/jacket-illustration.webp');
    const jW = 1056;
    const jH = 792;
    const jX = (canvas.width - jW) / 2;
    const jY = 60;
    ctx.drawImage(jacketImg, jX, jY, jW, jH);

    // 등판 이름 마킹
    ctx.fillStyle = '#b4e3d0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const isLong = Array.from(board.name).length > 10;
    ctx.font = `750 ${isLong ? 30 : 44}px "Pretendard Variable", Pretendard, sans-serif`;
    ctx.fillText(board.name, canvas.width / 2, jY + jH * 0.30);

    // 사인 12칸 합성 (흰색 반전)
    const notes = new Map(board.entries.map((entry) => [entry.slot, entry]));
    const gridX = jX + jW * 0.255;
    const gridY = jY + jH * 0.405;
    const gridW = jW * 0.49;
    const gridH = jH * 0.41;
    const cellW = gridW / 3;
    const cellH = gridH / 4;

    const uniqueSigs = [...new Set(board.entries.filter((e) => !e.hidden).map((e) => e.signature))];
    const loadedSigs = new Map();
    await Promise.all(uniqueSigs.map(async (sig) => {
      const asset = players[sig]?.asset;
      if (!asset) return;
      const img = await loadImg(asset);
      const off = document.createElement('canvas');
      off.width = img.naturalWidth;
      off.height = img.naturalHeight;
      const octx = off.getContext('2d');
      octx.drawImage(img, 0, 0);
      octx.globalCompositeOperation = 'source-in';
      octx.fillStyle = '#f2f5f3';
      octx.fillRect(0, 0, off.width, off.height);
      loadedSigs.set(sig, off);
    }));

    for (let index = 1; index <= 12; index++) {
      const entry = notes.get((board.page - 1) * 12 + index);
      if (!entry || entry.hidden) continue;
      const col = (index - 1) % 3;
      const row = Math.floor((index - 1) / 3);
      const sigCanvas = loadedSigs.get(entry.signature);
      if (!sigCanvas) continue;
      const pad = 10;
      const maxW = cellW - pad * 2;
      const maxH = cellH - pad * 2;
      const ratio = Math.min(maxW / sigCanvas.width, maxH / sigCanvas.height);
      const w = sigCanvas.width * ratio;
      const h = sigCanvas.height * ratio;
      const x = gridX + col * cellW + (cellW - w) / 2;
      const y = gridY + row * cellH + (cellH - h) / 2;
      ctx.drawImage(sigCanvas, x, y, w, h);
    }

    // 하단 워터마크
    ctx.fillStyle = '#646e68';
    ctx.font = '600 22px "Pretendard Variable", Pretendard, sans-serif';
    ctx.fillText(`Dplus KIA 사인 재킷 · ${board.name}`, canvas.width / 2, canvas.height - 46);

    const link = document.createElement('a');
    link.download = `${board.name}-jacket.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast('재킷 이미지를 저장했어요.');
  } catch {
    showToast('이미지 저장에 실패했어요.');
  } finally {
    saveImage.disabled = false;
  }
});

const saveRecapBtn = byId('save-recap');
saveRecapBtn.addEventListener('click', async () => {
  if (!board || !board.owner) return;
  saveRecapBtn.disabled = true;
  try {
    const allEntries = board.entries.filter((e) => !e.hidden && e.body !== null);
    const counts = new Map();
    for (const e of allEntries) counts.set(e.signature, (counts.get(e.signature) || 0) + 1);
    const topEntry = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    const collected = new Set(allEntries.map((e) => e.signature));

    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 1080, 1350);

    // 상단 타이틀 영역
    ctx.fillStyle = '#1f513b';
    ctx.font = '700 26px "Pretendard Variable", Pretendard, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('2026 Dplus KIA 사인 재킷 결산', 540, 86);

    ctx.fillStyle = '#141816';
    ctx.font = '800 50px "Pretendard Variable", Pretendard, sans-serif';
    ctx.fillText(board.name, 540, 148);

    // 재킷 일러스트
    const jacketImg = await loadImg('/assets/jacket-illustration.webp');
    const jW = 820;
    const jH = 615;
    const jX = (1080 - jW) / 2;
    const jY = 185;
    ctx.drawImage(jacketImg, jX, jY, jW, jH);

    ctx.fillStyle = '#b4e3d0';
    ctx.textBaseline = 'middle';
    const isLong = Array.from(board.name).length > 10;
    ctx.font = `750 ${isLong ? 24 : 34}px "Pretendard Variable", Pretendard, sans-serif`;
    ctx.fillText(board.name, 540, jY + jH * 0.30);

    // 사인 12칸
    const notes = new Map(board.entries.map((entry) => [entry.slot, entry]));
    const gridX = jX + jW * 0.255;
    const gridY = jY + jH * 0.405;
    const gridW = jW * 0.49;
    const gridH = jH * 0.41;
    const cellW = gridW / 3;
    const cellH = gridH / 4;

    const uniqueSigs = [...collected];
    const loadedSigs = new Map();
    await Promise.all(uniqueSigs.map(async (sig) => {
      const asset = players[sig]?.asset;
      if (!asset) return;
      const img = await loadImg(asset);
      const off = document.createElement('canvas');
      off.width = img.naturalWidth;
      off.height = img.naturalHeight;
      const octx = off.getContext('2d');
      octx.drawImage(img, 0, 0);
      octx.globalCompositeOperation = 'source-in';
      octx.fillStyle = '#f2f5f3';
      octx.fillRect(0, 0, off.width, off.height);
      loadedSigs.set(sig, off);
    }));

    for (let index = 1; index <= 12; index++) {
      const entry = notes.get((board.page - 1) * 12 + index);
      if (!entry || entry.hidden) continue;
      const col = (index - 1) % 3;
      const row = Math.floor((index - 1) / 3);
      const sigCanvas = loadedSigs.get(entry.signature);
      if (!sigCanvas) continue;
      const pad = 8;
      const ratio = Math.min((cellW - pad * 2) / sigCanvas.width, (cellH - pad * 2) / sigCanvas.height);
      const w = sigCanvas.width * ratio;
      const h = sigCanvas.height * ratio;
      ctx.drawImage(sigCanvas, gridX + col * cellW + (cellW - w) / 2, gridY + row * cellH + (cellH - h) / 2, w, h);
    }

    // 하단 결산 카드 박스 (3열 지표)
    ctx.textBaseline = 'alphabetic';
    const boxY = 845;
    const tiles = [
      { label: '받은 편지', value: `${allEntries.length}통` },
      { label: '모은 사인', value: `${collected.size} / ${Object.keys(players).length}명` },
      { label: '최다 사인', value: topEntry ? `${playerName(topEntry[0])} (${topEntry[1]})` : '-' }
    ];
    tiles.forEach((t, i) => {
      const x = 90 + i * 310;
      ctx.fillStyle = '#f6f7f8';
      ctx.beginPath();
      ctx.roundRect(x, boxY, 280, 128, 20);
      ctx.fill();
      ctx.fillStyle = '#646e68';
      ctx.font = '600 22px "Pretendard Variable", Pretendard, sans-serif';
      ctx.fillText(t.label, x + 140, boxY + 48);
      ctx.fillStyle = '#141816';
      ctx.font = '750 30px "Pretendard Variable", Pretendard, sans-serif';
      ctx.fillText(t.value, x + 140, boxY + 95);
    });

    // 대표 한마디 미리보기
    if (allEntries[0]) {
      ctx.fillStyle = '#e9f3ee';
      ctx.beginPath();
      ctx.roundRect(90, 1005, 900, 210, 24);
      ctx.fill();
      ctx.fillStyle = '#1f513b';
      ctx.font = '700 22px "Pretendard Variable", Pretendard, sans-serif';
      const qLabel = allEntries[0].question ? `Q. ${allEntries[0].question}` : `${playerName(allEntries[0].signature)} 사인 편지`;
      ctx.fillText(qLabel.slice(0, 34), 540, 1058);

      ctx.fillStyle = '#141816';
      ctx.font = '600 28px "Pretendard Variable", Pretendard, sans-serif';
      const msg = allEntries[0].body.replace(/\s+/g, ' ');
      const line1 = msg.slice(0, 26);
      const line2 = msg.slice(26, 52) + (msg.length > 52 ? '…' : '');
      ctx.fillText(line1, 540, 1118);
      if (line2) ctx.fillText(line2, 540, 1162);
    }

    ctx.fillStyle = '#646e68';
    ctx.font = '600 22px "Pretendard Variable", Pretendard, sans-serif';
    ctx.fillText('Dplus KIA 사인 재킷', 540, 1290);

    const link = document.createElement('a');
    link.download = `${board.name}-2026-recap.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast('결산 카드를 저장했어요.');
  } catch {
    showToast('결산 카드 저장에 실패했어요.');
  } finally {
    saveRecapBtn.disabled = false;
  }
});

const createButton = byId('create-submit');
const createClose = byId('create-close');
byId('create-open').addEventListener('click', () => {
  createDialog.showModal();
  byId('create-title').focus();
});
createClose.addEventListener('click', () => createDialog.close());
createDialog.addEventListener('cancel', (event) => { if (createButton.disabled) event.preventDefault(); });
createDialog.addEventListener('close', () => byId('create-open').focus());

function renderSelectedPrompts() {
  const container = byId('selected-prompts');
  container.replaceChildren();
  for (let i = 0; i < createPrompts.length; i++) {
    const tag = document.createElement('span');
    tag.className = 'selected-prompt-tag';
    tag.append(document.createTextNode(createPrompts[i]));
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.setAttribute('aria-label', '질문 삭제');
    rm.textContent = '×';
    rm.addEventListener('click', () => {
      createPrompts.splice(i, 1);
      renderSelectedPrompts();
    });
    tag.append(rm);
    container.append(tag);
  }
  container.hidden = createPrompts.length === 0;
  for (const chip of document.querySelectorAll('#prompt-presets .preset-chip')) {
    chip.classList.toggle('added', createPrompts.includes(chip.textContent));
  }
}

function addCreatePrompt(text) {
  const q = text.trim();
  if (!q) return;
  if (createPrompts.includes(q)) {
    createPrompts = createPrompts.filter((item) => item !== q);
    renderSelectedPrompts();
    return;
  }
  if (createPrompts.length >= 5) {
    showToast('질문은 최대 5개까지 추가할 수 있어요.');
    return;
  }
  createPrompts.push(q);
  renderSelectedPrompts();
}

byId('add-prompt-btn').addEventListener('click', () => {
  const input = byId('jersey-prompt-input');
  addCreatePrompt(input.value);
  input.value = '';
  input.focus();
});

for (const chip of document.querySelectorAll('#prompt-presets .preset-chip')) {
  chip.addEventListener('click', () => addCreatePrompt(chip.textContent));
}

byId('create-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (createButton.disabled) return;
  const errorBox = byId('create-error');
  const password = byId('create-password');
  errorBox.hidden = true;
  if (!isFourCharacterPassword(password.value)) {
    errorBox.textContent = '비밀번호를 4글자로 입력해 주세요.';
    errorBox.hidden = false;
    password.focus();
    return;
  }
  createButton.disabled = createClose.disabled = true;
  createButton.setAttribute('aria-busy', 'true');
  try {
    const result = await post('create', {
      name: byId('jersey-name').value.trim(),
      prompts: createPrompts,
      password: password.value
    });
    const url = new URL('/', location.origin);
    url.searchParams.set('j', result.jersey);
    location.assign(url.href);
  } catch (error) {
    errorBox.textContent = error.status ? error.message : '링크를 만들지 못했어요. 다시 시도해 주세요.';
    errorBox.hidden = false;
  } finally {
    createButton.disabled = createClose.disabled = false;
    createButton.setAttribute('aria-busy', 'false');
  }
});

if (jersey) {
  byId('main').classList.add('is-board');
  byId('start').hidden = true;
  byId('board').hidden = false;
  load();
}
