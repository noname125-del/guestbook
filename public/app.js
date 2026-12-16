import { isFourCharacterPassword, players } from '/players.js';

const byId = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const jersey = params.get('j');

const PRESET_QUIZ_POOL = [
  { q: 'LCK 볼 때 내가 제일 자주 시켜 먹는 야식·간식은?', options: ['치킨·피자', '떡볶이·분식', '커피·음료만', '안 먹고 집중'] },
  { q: '응원하는 경기를 진 날 내가 하는 행동은?', options: ['커뮤니티 안 봄', '다시보기 정독', '다른 팀 경기로 힐링', '바로 잠듦'] },
  { q: '내가 생각하는 LCK 직관의 꽃은?', options: ['선수 팬서비스', '현장 응원 열기', '치어풀·굿즈 인증', '직관 후 뒤풀이'] },
  { q: '경기 볼 때 내가 제일 심장 떨리는 순간은?', options: ['장로·바론 한타', '넥서스 앞 수비·백도어', '5꽉 풀세트 밴픽', '역전각 잡힐 때'] },
  { q: '5명 중 내가 제일 좋아하는 선수 사인은?', options: ['도란', '카나비', '쇼메이커', '스매쉬·딜라이트'] },
  { q: '내가 가장 선호하는 LCK 시청 스타일은?', options: ['혼자 집중해서 봄', '친구랑 단톡·디코', '롤파크 직관 러버', '하이라이트 위주'] },
  { q: '응원 선수가 POG 받았을 때 내 반응은?', options: ['소리부터 지름', '짤·클립 저장부터', '조용히 미소', '인터뷰까지 풀시청'] },
  { q: '올해 내가 제일 많이 돌려본 경기 영상은?', options: ['짜릿한 역전승', '최애 선수 캐리쇼', '5꽉 명경기', '보이스컴·비하인드'] },
  { q: '스토브리그 때 내가 제일 자주 하는 행동은?', options: ['오피셜 뜰 때까지 새로고침', '루머·썰 정독', '마음 비우고 기다림', '지난 시즌 복습'] },
  { q: '선수한테 팬서비스로 딱 하나만 받을 수 있다면?', options: ['유니폼 사인', '셀카·포즈', '이름 불러주기', '응원 메시지'] },
  { q: '롤파크 직관 갈 때 내가 꼭 챙기는 필수템은?', options: ['응원봉·슬로건', '보조배터리', '카메라·망원렌즈', '몸만 가볍게'] },
  { q: '내년에 같이 직관 갈 때 나랑 제일 잘 맞을 타입은?', options: ['열정 응원러', '조용한 감상러', '사진·기록러', '맛집·먹부림러'] }
];

const createDialog = byId('create-dialog');
const dialog = byId('message-dialog');
const title = byId('dialog-title');
const takeSetup = byId('take-setup');
const picker = byId('signature-options');
const runner = byId('quiz-runner');
const resultView = byId('quiz-result');
const unlockForm = byId('unlock-form');
const inbox = byId('inbox');
const readView = byId('read-view');
const panels = [takeSetup, runner, resultView, unlockForm, inbox, readView];

const setupError = byId('setup-error');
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

// 출제 에디터 상태
let draftQuestions = Array.from({ length: 10 }, () => ({ q: '', options: ['', '', '', ''], a: 0 }));
let activeQIndex = 0;

// 응시 상태
let takerNickname = '';
let takerAnswers = Array(10).fill(null);
let runnerIndex = 0;

// 답안지 상세
let currentEntries = [];
let currentReviewIndex = 0;

function showToast(text) {
  clearTimeout(toastTimer);
  toastEl.textContent = text;
  toastEl.hidden = false;
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2200);
}

function parseBoardMeta(raw) {
  if (!raw) return { number: '', questions: [] };
  try {
    const parsed = JSON.parse(raw);
    return {
      number: typeof parsed?.number === 'string' ? parsed.number : '',
      questions: Array.isArray(parsed?.questions) ? parsed.questions : []
    };
  } catch {
    return { number: '', questions: [] };
  }
}

function parseNoteBody(raw) {
  if (!raw) return { answers: [], note: '', score: 0 };
  try {
    const parsed = JSON.parse(raw);
    return {
      answers: Array.isArray(parsed?.answers) ? parsed.answers : [],
      note: typeof parsed?.note === 'string' ? parsed.note : '',
      score: Number(parsed?.score) || 0
    };
  } catch {
    return { answers: [], note: '', score: 0 };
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

function isQuestionValid(item) {
  const q = cleanText(item.q);
  const validOpts = item.options.map((o) => cleanText(o)).filter(Boolean);
  return q.length > 0 && validOpts.length >= 2 && cleanText(item.options[item.a]).length > 0;
}

function syncCurrentEditorToDraft() {
  const item = draftQuestions[activeQIndex];
  item.q = byId('q-text').value;
  for (let i = 0; i < 4; i += 1) {
    item.options[i] = byId(`q-opt-${i}`).value;
  }
  const checked = document.querySelector('input[name="correct-opt"]:checked');
  item.a = checked ? Number(checked.value) : 0;
}

function renderQuizEditor() {
  const tabsEl = byId('quiz-tabs');
  tabsEl.replaceChildren();
  let readyCount = 0;
  draftQuestions.forEach((item, idx) => {
    const ok = isQuestionValid(item);
    if (ok) readyCount += 1;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'quiz-tab' + (idx === activeQIndex ? ' active' : '') + (ok ? ' done' : '');
    btn.textContent = `Q${idx + 1}`;
    btn.addEventListener('click', () => {
      syncCurrentEditorToDraft();
      activeQIndex = idx;
      renderQuizEditor();
    });
    tabsEl.append(btn);
  });

  byId('quiz-ready-count').textContent = `(${readyCount}/10 완성)`;
  byId('quiz-num-badge').textContent = `Q${activeQIndex + 1}`;
  const current = draftQuestions[activeQIndex];
  byId('q-text').value = current.q;
  for (let i = 0; i < 4; i += 1) {
    byId(`q-opt-${i}`).value = current.options[i] || '';
  }
  const radio = byId(`correct-${current.a}`) || byId('correct-0');
  radio.checked = true;
  byId('q-prev').disabled = activeQIndex === 0;
  byId('q-next').disabled = activeQIndex === 9;
}

function initPresetDrawer() {
  const drawer = byId('preset-drawer');
  drawer.replaceChildren();
  PRESET_QUIZ_POOL.forEach((preset) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'preset-pick-chip';
    chip.textContent = preset.q;
    chip.addEventListener('click', () => {
      draftQuestions[activeQIndex] = {
        q: preset.q,
        options: [...preset.options],
        a: 0
      };
      renderQuizEditor();
      drawer.hidden = true;
    });
    drawer.append(chip);
  });
}

function autofillEmptyQuestions() {
  syncCurrentEditorToDraft();
  let poolIdx = 0;
  const used = new Set(draftQuestions.map((d) => cleanText(d.q)));
  for (let i = 0; i < 10; i += 1) {
    if (!isQuestionValid(draftQuestions[i])) {
      while (poolIdx < PRESET_QUIZ_POOL.length && used.has(PRESET_QUIZ_POOL[poolIdx].q)) {
        poolIdx += 1;
      }
      const preset = PRESET_QUIZ_POOL[poolIdx % PRESET_QUIZ_POOL.length];
      poolIdx += 1;
      used.add(preset.q);
      draftQuestions[i] = { q: preset.q, options: [...preset.options], a: 0 };
    }
  }
  renderQuizEditor();
  showToast('빈 문제를 추천 질문으로 채웠어요');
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
  showError(setupError, '');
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
      renderPicker();
    });
    return button;
  }));
}

function startRunner() {
  runnerIndex = 0;
  takerAnswers = Array(10).fill(null);
  byId('taker-note').value = '';
  renderRunnerStep();
  showPanel(runner, '연말고사 풀기', () => showPanel(takeSetup, '응시 준비'));
}

function renderRunnerStep() {
  const meta = parseBoardMeta(board.prompt);
  const qItem = meta.questions[runnerIndex];
  if (!qItem) return;

  byId('runner-step').textContent = `${runnerIndex + 1} / 10`;
  byId('progress-fill').style.width = `${(runnerIndex + 1) * 10}%`;
  byId('runner-question').textContent = qItem.q;

  const optsEl = byId('runner-options');
  optsEl.replaceChildren();
  qItem.options.forEach((optText, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'runner-opt-btn' + (takerAnswers[runnerIndex] === idx ? ' selected' : '');
    const num = document.createElement('span');
    num.className = 'runner-opt-num';
    num.textContent = String(idx + 1);
    const label = document.createElement('span');
    label.textContent = optText;
    btn.append(num, label);
    btn.addEventListener('click', () => {
      takerAnswers[runnerIndex] = idx;
      showError(formError, '');
      if (runnerIndex < 9) {
        runnerIndex += 1;
        renderRunnerStep();
      } else {
        renderRunnerStep();
      }
    });
    optsEl.append(btn);
  });

  const isLast = runnerIndex === 9;
  byId('runner-note-wrap').hidden = !isLast;
  byId('runner-prev').hidden = runnerIndex === 0;
  byId('runner-next').hidden = isLast;
  submit.hidden = !isLast;
}

function showResultPanel(data) {
  byId('result-score').textContent = `${data.score}점`;
  byId('result-sub').textContent = `10문제 중 ${data.correct}개를 맞혔어요!`;
  const grid = byId('result-ox-grid');
  grid.replaceChildren();
  (data.results || []).forEach((ok, idx) => {
    const chip = document.createElement('div');
    chip.className = 'ox-chip ' + (ok ? 'ok' : 'ng');
    chip.textContent = `Q${idx + 1} ${ok ? 'O' : 'X'}`;
    grid.append(chip);
  });
  showPanel(resultView, '채점 결과');
}

function renderBoard(data) {
  board = data;
  const meta = parseBoardMeta(data.prompt);
  document.title = `${data.name}의 2026 연말고사`;
  byId('board-title-text').textContent = `${data.name}의 연말고사`;
  byId('name-patch').textContent = data.name;
  const numberPatch = byId('number-patch');
  if (meta.number) {
    numberPatch.textContent = `#${meta.number}`;
    numberPatch.hidden = false;
  } else {
    numberPatch.hidden = true;
  }

  byId('board-count').textContent = `${data.entries.length}/12`;
  byId('board-number').textContent = `${data.page} / ${data.pages}`;
  byId('pager').hidden = data.pages <= 1;
  previous.disabled = data.page <= 1;
  next.disabled = data.page >= data.pages;
  read.textContent = data.owner ? '답안지 보기' : '출제자 답안지';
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
      const nickname = entry.question || '익명';
      cell.setAttribute('aria-label', `${nickname} (${players[entry.signature].name} 사인)`);
      const tag = document.createElement('span');
      tag.className = 'slot-score-tag';
      tag.textContent = nickname;
      cell.append(autograph(entry.signature), tag);
      cell.addEventListener('click', () => {
        if (board.owner) {
          openReviewBySlot(entry.slot);
        } else {
          showToast(`${nickname} · ${players[entry.signature].name} 사인`);
        }
      });
    } else if (entry?.hidden) {
      cell.classList.add('hidden-slot');
      cell.disabled = true;
    } else {
      cell.classList.add('empty');
      cell.setAttribute('aria-label', `${slot}번 자리에서 시험 보기`);
      const plus = document.createElement('span');
      plus.className = 'slot-plus';
      plus.textContent = '+';
      cell.append(plus);
      cell.addEventListener('click', () => {
        selectedSlot = slot;
        openTakeSetup();
      });
    }
    slots.push(cell);
  }
  byId('slots').replaceChildren(...slots);
}

function openTakeSetup() {
  pickerChoice = Object.keys(players)[0];
  byId('taker-nickname').value = takerNickname;
  renderPicker();
  showPanel(takeSetup, '응시 준비');
}

function openInbox() {
  currentEntries = board.entries
    .filter((e) => !e.hidden)
    .map((e) => {
      const parsedBody = parseNoteBody(e.body);
      return {
        ...e,
        nickname: e.question || '익명',
        score: parsedBody.score,
        parsedBody
      };
    })
    .sort((a, b) => b.score - a.score || a.slot - b.slot);

  const statsEl = byId('inbox-stats');
  if (currentEntries.length) {
    const avg = Math.round(currentEntries.reduce((s, e) => s + e.score, 0) / currentEntries.length);
    statsEl.textContent = `총 ${currentEntries.length}명 · 평균 ${avg}점`;
  } else {
    statsEl.textContent = '아직 응시자가 없어요';
  }

  const listEl = byId('inbox-list');
  listEl.replaceChildren();
  if (!currentEntries.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-message';
    empty.textContent = '아직 시험을 본 친구가 없어요.';
    listEl.append(empty);
  } else {
    currentEntries.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'inbox-item';
      const textWrap = document.createElement('div');
      textWrap.className = 'inbox-item-text';
      const head = document.createElement('span');
      head.className = 'inbox-item-title';
      head.textContent = `${idx + 1}위 · ${item.nickname} (${item.score}점)`;
      const preview = document.createElement('span');
      preview.className = 'inbox-item-preview';
      preview.textContent = item.parsedBody.note || `${players[item.signature]?.name || ''} 사인`;
      textWrap.append(head, preview);
      btn.append(textWrap, autograph(item.signature));
      btn.addEventListener('click', () => {
        currentReviewIndex = idx;
        openReview();
      });
      listEl.append(btn);
    });
  }
  showPanel(inbox, '출제자 답안지');
}

function openReviewBySlot(slot) {
  currentEntries = board.entries
    .filter((e) => !e.hidden)
    .map((e) => {
      const parsedBody = parseNoteBody(e.body);
      return {
        ...e,
        nickname: e.question || '익명',
        score: parsedBody.score,
        parsedBody
      };
    })
    .sort((a, b) => b.score - a.score || a.slot - b.slot);
  const idx = currentEntries.findIndex((e) => e.slot === slot);
  currentReviewIndex = idx >= 0 ? idx : 0;
  openReview();
}

function openReview() {
  const entry = currentEntries[currentReviewIndex];
  if (!entry) return;
  const meta = parseBoardMeta(board.prompt);

  const head = byId('letter-head');
  head.replaceChildren();
  const titleSpan = document.createElement('span');
  titleSpan.textContent = `${entry.nickname} · ${entry.score}점`;
  head.append(titleSpan, autograph(entry.signature));

  const noteBox = byId('taker-note-box');
  if (entry.parsedBody.note) {
    noteBox.textContent = `"${entry.parsedBody.note}"`;
    noteBox.hidden = false;
  } else {
    noteBox.hidden = true;
  }

  const list = byId('answer-review-list');
  list.replaceChildren();
  meta.questions.forEach((qItem, idx) => {
    const chosenIdx = entry.parsedBody.answers[idx];
    const ok = chosenIdx === qItem.a;
    const row = document.createElement('div');
    row.className = 'review-row';
    const qEl = document.createElement('div');
    qEl.className = 'review-q';
    qEl.textContent = `Q${idx + 1}. ${qItem.q}`;
    const aEl = document.createElement('div');
    aEl.className = 'review-a ' + (ok ? 'ok' : 'ng');
    const chosenText = qItem.options[chosenIdx] ?? '-';
    const correctText = qItem.options[qItem.a] ?? '-';
    aEl.textContent = ok
      ? `O 선택: ${chosenText}`
      : `X 선택: ${chosenText} (정답: ${correctText})`;
    row.append(qEl, aEl);
    list.append(row);
  });

  byId('prev-letter').disabled = currentReviewIndex <= 0;
  byId('next-letter').disabled = currentReviewIndex >= currentEntries.length - 1;
  byId('read-pos').textContent = `${currentReviewIndex + 1} / ${currentEntries.length}`;
  showPanel(readView, `${entry.nickname}의 답안지`, openInbox);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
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
    ctx.fillText(`2026 연말고사 · ${board.name}`, W / 2, 54);

    const jW = 1040;
    const jH = Math.round((jacketImg.height / jacketImg.width) * jW);
    const jX = (W - jW) / 2;
    const jY = 86;
    ctx.drawImage(jacketImg, jX, jY, jW, jH);

    const meta = parseBoardMeta(board.prompt);
    ctx.fillStyle = '#1f513b';
    ctx.font = '800 32px Pretendard, sans-serif';
    ctx.fillText(board.name, W / 2, jY + jH * 0.25);
    if (meta.number) {
      ctx.fillStyle = '#191b1a';
      ctx.font = '800 22px Pretendard, sans-serif';
      ctx.fillText(`#${meta.number}`, W / 2, jY + jH * 0.295);
    }

    const bySlot = new Map(board.entries.map((e) => [e.slot, e]));
    const startSlot = (board.page - 1) * 12 + 1;
    const gridX = jX + jW * 0.285;
    const gridY = jY + jH * 0.34;
    const gridW = jW * 0.43;
    const gridH = jH * 0.47;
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
      const sW = cellW * 0.72;
      const sH = Math.min(cellH * 0.56, (signImg.height / signImg.width) * sW);
      ctx.drawImage(signImg, cx - sW / 2, cy - sH / 2 - 6, sW, sH);
      const nickname = entry.question || '익명';
      ctx.fillStyle = '#1f513b';
      ctx.font = '700 14px Pretendard, sans-serif';
      ctx.fillText(nickname, cx, cy + sH / 2 + 10);
    }

    ctx.fillStyle = '#6f7774';
    ctx.font = '600 18px Pretendard, sans-serif';
    ctx.fillText(`${board.entries.length}명 응시 · 2026 연말고사`, W / 2, H - 36);

    const a = document.createElement('a');
    a.download = `${board.name}-연말고사.png`;
    a.href = canvas.toDataURL('image/png');
    a.click();
    showToast('이미지로 저장했어요');
  } catch {
    showToast('저장에 실패했어요');
  } finally {
    setBusy(saveImage, false);
  }
}

async function downloadRecapImage() {
  if (!board) return;
  const entries = currentEntries;
  const canvas = document.createElement('canvas');
  const W = 900;
  const H = 1120;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#f6f7f8';
  roundRect(ctx, 44, 44, W - 88, H - 88, 28);
  ctx.fill();

  ctx.fillStyle = '#1f513b';
  ctx.font = '700 22px Pretendard, sans-serif';
  ctx.fillText('2026 연말고사 성적표', 84, 112);

  ctx.fillStyle = '#191b1a';
  ctx.font = '800 40px Pretendard, sans-serif';
  ctx.fillText(`${board.name}의 시험 결과`, 84, 166);

  const avg = entries.length ? Math.round(entries.reduce((s, e) => s + e.score, 0) / entries.length) : 0;
  ctx.fillStyle = '#6f7774';
  ctx.font = '600 22px Pretendard, sans-serif';
  ctx.fillText(`총 ${entries.length}명 응시 · 평균 ${avg}점`, 84, 210);

  let y = 266;
  entries.slice(0, 10).forEach((item, idx) => {
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, 84, y, W - 168, 66, 16);
    ctx.fill();
    ctx.fillStyle = idx === 0 ? '#1f513b' : '#6f7774';
    ctx.font = '800 22px Pretendard, sans-serif';
    ctx.fillText(`${idx + 1}위`, 110, y + 41);

    ctx.fillStyle = '#191b1a';
    ctx.font = '700 22px Pretendard, sans-serif';
    ctx.fillText(`${item.nickname} (${players[item.signature]?.name || ''})`, 176, y + 41);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#1f513b';
    ctx.font = '800 24px Pretendard, sans-serif';
    ctx.fillText(`${item.score}점`, W - 110, y + 41);
    ctx.textAlign = 'left';
    y += 78;
  });

  const a = document.createElement('a');
  a.download = `${board.name}-성적표.png`;
  a.href = canvas.toDataURL('image/png');
  a.click();
  showToast('성적표 이미지를 저장했어요');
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
  setStatus('시험지를 불러오는 중…');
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

// 초기 분기
if (!jersey) {
  byId('top').hidden = true;
  byId('start').hidden = false;
  byId('board').hidden = true;
  initPresetDrawer();
  renderQuizEditor();

  byId('create-open').addEventListener('click', () => {
    returnFocus = document.activeElement;
    showError(byId('create-error'), '');
    createDialog.showModal();
    byId('create-title').focus();
  });
  byId('create-close').addEventListener('click', () => createDialog.close());

  byId('toggle-presets').addEventListener('click', () => {
    const drawer = byId('preset-drawer');
    drawer.hidden = !drawer.hidden;
  });
  byId('autofill-quiz').addEventListener('click', autofillEmptyQuestions);
  byId('q-prev').addEventListener('click', () => {
    if (activeQIndex > 0) {
      syncCurrentEditorToDraft();
      activeQIndex -= 1;
      renderQuizEditor();
    }
  });
  byId('q-next').addEventListener('click', () => {
    if (activeQIndex < 9) {
      syncCurrentEditorToDraft();
      activeQIndex += 1;
      renderQuizEditor();
    }
  });

  byId('create-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    syncCurrentEditorToDraft();
    const errorEl = byId('create-error');
    const name = cleanText(byId('jersey-name').value);
    const number = cleanText(byId('jersey-number').value).replace(/\D/g, '').slice(0, 2);
    const password = byId('create-password').value;

    if (!name) return showError(errorEl, '출제자 이름을 적어 주세요.');
    const prepared = [];
    for (let i = 0; i < 10; i += 1) {
      const item = draftQuestions[i];
      const q = cleanText(item.q);
      const opts = item.options.map((o) => cleanText(o)).filter(Boolean);
      const chosenRaw = cleanText(item.options[item.a]);
      const a = opts.indexOf(chosenRaw);
      if (!q || opts.length < 2 || a === -1) {
        activeQIndex = i;
        renderQuizEditor();
        return showError(errorEl, `${i + 1}번 문제의 질문, 보기(2개 이상), 정답을 완성해 주세요.`);
      }
      prepared.push({ q, options: opts, a });
    }
    if (!isFourCharacterPassword(password)) {
      return showError(errorEl, '관리 비밀번호를 4글자로 입력해 주세요.');
    }

    const btn = byId('create-submit');
    setBusy(btn, true);
    showError(errorEl, '');
    try {
      const created = await api('POST', { operation: 'create', name, number, questions: prepared, password });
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

  previous.addEventListener('click', () => { if (board?.page > 1) load(board.page - 1); });
  next.addEventListener('click', () => { if (board && board.page < board.pages) load(board.page + 1); });
  saveImage.addEventListener('click', downloadJacketImage);
  byId('save-recap').addEventListener('click', downloadRecapImage);
  share.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      showToast('시험지 링크를 복사했어요');
    } catch {
      showToast('주소창의 링크를 복사해 주세요');
    }
  });

  write.addEventListener('click', () => {
    selectedSlot = null;
    openTakeSetup();
  });

  byId('start-quiz-btn').addEventListener('click', () => {
    const nick = cleanText(byId('taker-nickname').value);
    if (!nick) return showError(setupError, '이름(닉네임)을 입력해 주세요.');
    if (!pickerChoice) return showError(setupError, '사인을 골라 주세요.');
    takerNickname = nick;
    pending = crypto.randomUUID();
    startRunner();
  });

  byId('runner-prev').addEventListener('click', () => {
    if (runnerIndex > 0) {
      runnerIndex -= 1;
      renderRunnerStep();
    }
  });
  byId('runner-next').addEventListener('click', () => {
    if (takerAnswers[runnerIndex] === null) {
      return showError(formError, '보기를 하나 골라 주세요.');
    }
    if (runnerIndex < 9) {
      runnerIndex += 1;
      renderRunnerStep();
    }
  });

  runner.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    if (takerAnswers.some((a) => a === null)) {
      return showError(formError, '10문제를 모두 선택해 주세요.');
    }
    sending = true;
    setBusy(submit, true);
    showError(formError, '');
    try {
      const res = await api('POST', {
        operation: 'write',
        nickname: takerNickname,
        signature: pickerChoice,
        answers: takerAnswers,
        note: cleanText(byId('taker-note').value),
        slot: selectedSlot,
        key: pending
      });
      pending = null;
      showResultPanel(res);
      load(board?.page);
    } catch (err) {
      showError(formError, err.message);
    } finally {
      sending = false;
      setBusy(submit, false);
    }
  });

  byId('result-done').addEventListener('click', closeDialog);

  read.addEventListener('click', () => {
    if (board?.owner) return openInbox();
    showPanel(unlockForm, '출제자 답안지');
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
    if (currentReviewIndex > 0) {
      currentReviewIndex -= 1;
      openReview();
    }
  });
  byId('next-letter').addEventListener('click', () => {
    if (currentReviewIndex < currentEntries.length - 1) {
      currentReviewIndex += 1;
      openReview();
    }
  });

  byId('close').addEventListener('click', closeDialog);
  back.addEventListener('click', () => backAction?.());
  dialog.addEventListener('close', () => returnFocus?.focus());

  load();
}
