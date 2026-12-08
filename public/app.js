const app = document.querySelector('#app');
const dialog = document.querySelector('#qr-dialog');
const footer = document.querySelector('#footer');
const params = new URLSearchParams(location.search);
const trainerMode = /^\/trainer\/?$/.test(location.pathname) || params.get('trainer') === '1';
const roomCode = params.get('room')?.toUpperCase();
const validRoom = value => /^[0-9A-F]{8}$/.test(value ?? '');
const esc = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const fmt = value => value.replace('H2S', 'H₂S');
const createToken = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, '0')).join('');
const readLocal = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const writeLocal = (key, value) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* The active page still works in private browsing. */ }
};
let quiz, trainer, student, current, draft = [], qrUrl, lastTrainerSignature = '';
let timer, busy = false, syncing = false, chosenQuestion = 1;
let trainerResults, trainerKeys, loadingKeys = false, showKnowledge = false;

async function request(path, { method = 'GET', body, token, blob = false } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw Object.assign(new Error(data.error ?? 'De verbinding is onderbroken. Probeer opnieuw.'), { status: response.status });
  }
  return blob ? response.blob() : response.json();
}

function notice(message = '', bad = false) {
  const area = document.querySelector('#notice');
  if (area) {
    area.textContent = message;
    area.classList.toggle('bad', bad);
  }
}

function listen(selector, event, fn) {
  document.querySelector(selector)?.addEventListener(event, fn);
}

function launchPoll(fn) {
  clearInterval(timer);
  timer = setInterval(() => {
    if (document.visibilityState === 'visible' && !busy) void fn();
  }, 2500);
}

function focusMain() {
  const heading = app.querySelector('h1');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

const roomPath = (code, action) => `/api/room/${code}/${action}`;
const trainerCall = (action, opts = {}) => request(roomPath(trainer.room, action), { ...opts, token: trainer.trainer });
const studentCall = (action, opts = {}) => request(roomPath(roomCode, action), { ...opts, token: student });
const trainerStorage = () => `dts-${quiz.code}-trainer`;
const studentStorage = () => `dts-${quiz.code}-student-${roomCode}`;
const live = '<p id="notice" class="notice" role="status" aria-live="polite"></p>';
const homeLink = '<a class="quiet" href="/">Terug naar start</a>';

function hero(title, intro, content) {
  return `<section class="hero"><div class="hero-copy"><p class="eyebrow">Deltalinqs Poortinstructie · ${fmt(quiz.code)}</p>
    <h1>${title}</h1><p class="intro">${intro}</p>${content}</div>
    <img class="hero-photo" src="/hero.webp" alt="${esc(quiz.photoAlt)}"></section>`;
}

function home() {
  app.innerHTML = hero(`Voorkennischeck <span>${fmt(quiz.code)}</span>`,
    `${esc(quiz.name)} · ${esc(quiz.summary)}`,
    '<p class="quiet">Beantwoord acht vragen vóór de training. Daarna bespreek je de keuzes met de groep.</p>') +
    `<div class="start-grid"><section class="panel"><h2>Meedoen</h2><p>Scan de QR op het scherm of vul de sessiecode in.</p>
    <form id="room-form"><label for="room-code">Sessiecode</label><div class="inline"><input id="room-code" maxlength="8" pattern="[A-Fa-f0-9]{8}" required autocomplete="off" autocapitalize="characters">
    <button class="primary">Open sessie</button></div></form></section>
    <section class="panel"><h2>Trainer</h2><p>Start een nieuwe groep en projecteer daarna de deelnemers-QR.</p><a class="button secondary" href="/trainer">Naar trainer</a></section></div>`;
  listen('#room-form', 'submit', event => {
    event.preventDefault();
    location.href = `/?room=${document.querySelector('#room-code').value.trim().toUpperCase()}`;
  });
}

function trainerStart(message = '') {
  clearInterval(timer);
  app.innerHTML = hero(`Trainer · <span>${fmt(quiz.code)}</span>`,
    `Start de voorkennischeck voor ${esc(quiz.name.toLowerCase())} en toon de QR-code aan de groep.`, '') +
    `<section class="panel entry"><h2>Nieuwe groepssessie</h2>
      <p>Deelnemers krijgen een nummer en kunnen hun voornaam invullen. Namen en antwoorden verdwijnen bij afsluiten of na zes uur.</p>
      <div class="inline"><button id="start-session" class="primary">Start groepssessie</button>${homeLink}</div>${live}</section>`;
  if (message) notice(message);
  listen('#start-session', 'click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    notice('Sessie starten…');
    try {
      trainer = await request('/api/room', { method: 'POST' });
      writeLocal(trainerStorage(), trainer);
      await trainerRoom();
    } catch (reason) { notice(reason.message, true); button.disabled = false; }
  });
}

async function ensureQR() {
  if (qrUrl) return qrUrl;
  const blob = await trainerCall('qr', { blob: true });
  qrUrl = URL.createObjectURL(blob);
  return qrUrl;
}

function qrMarkup() {
  return `<img class="qr" src="${qrUrl}" width="240" height="240" alt="QR-code voor deelname aan sessie ${trainer.room}">
  <p class="room-code">${trainer.room}</p>`;
}

function projectQR() {
  document.querySelector('#qr-content').innerHTML = `<h2>Scan met je telefoon</h2>${qrMarkup()}<button id="close-qr" class="secondary">Sluit grote QR-code</button>`;
  dialog.showModal();
  listen('#close-qr', 'click', () => dialog.close());
}

function releaseTrainer(message) {
  writeLocal(trainerStorage(), null);
  if (qrUrl) URL.revokeObjectURL(qrUrl);
  qrUrl = undefined;
  trainer = undefined;
  lastTrainerSignature = '';
  trainerResults = trainerKeys = undefined;
  loadingKeys = showKnowledge = false;
  if (dialog.open) dialog.close();
  trainerStart(message);
}

async function trainerRoom() {
  app.innerHTML = `<div class="dashboard-title"><div><p class="eyebrow">Voorkennischeck · Trainer</p><h1>${fmt(quiz.code)} groepssessie</h1></div>
    <button id="end-session" class="secondary danger">Sessie afsluiten en wissen</button></div>
    ${live}<div class="dashboard"><aside class="panel join-card"><h2>Laat de groep meedoen</h2><div id="qr-area">QR-code wordt gemaakt…</div>
    <div class="join-actions"><button class="primary" id="large-qr" disabled>QR-code vergroten</button><button class="secondary" id="copy-join">Deelnamelink kopiëren</button></div>
    <a id="participant-link" class="quiet" href="/?room=${trainer.room}" target="_blank" rel="noopener">Open deelnamelink</a></aside>
    <section class="panel results"><h2>Live resultaten</h2><div id="results"></div></section></div>`;
  try {
    await ensureQR();
    document.querySelector('#qr-area').innerHTML = qrMarkup();
    document.querySelector('#large-qr').disabled = false;
  } catch (reason) {
    if ([403, 404].includes(reason.status)) return releaseTrainer(reason.message);
    notice('De QR-code kon niet worden geladen. Gebruik de deelnamelink of vernieuw de pagina.', true);
  }
  listen('#large-qr', 'click', projectQR);
  listen('#copy-join', 'click', async () => {
    const url = document.querySelector('#participant-link').href;
    try { await navigator.clipboard.writeText(url); notice('Deelnamelink gekopieerd.'); }
    catch { notice(`Deelnamelink: ${url}`); }
  });
  listen('#end-session', 'click', async event => {
    if (!confirm('Wil je deze sessie beëindigen en alle antwoorden wissen?')) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await trainerCall('close', { method: 'POST', body: {} });
      releaseTrainer('De groepssessie is afgesloten. De antwoorden zijn gewist.');
    } catch (reason) {
      if (reason.status === 404) releaseTrainer(reason.message);
      else { notice(reason.message, true); button.disabled = false; }
    }
  });
  await syncTrainer();
  if (trainer) launchPoll(syncTrainer);
}

async function syncTrainer() {
  if (syncing || !trainer) return;
  const active = trainer;
  syncing = true;
  try {
    const data = await trainerCall('results');
    if (trainer !== active) return;
    trainerResults = data;
    const signature = JSON.stringify(data);
    if (signature !== lastTrainerSignature) {
      lastTrainerSignature = signature;
      if (data.phase === 'review') chosenQuestion = data.focus;
      paintResults(data);
    }
    const area = document.querySelector('#notice');
    if (area?.classList.contains('bad')) notice('');
  } catch (reason) {
    if (trainer !== active) return;
    if ([403, 404].includes(reason.status)) releaseTrainer(reason.message);
    else notice('De resultaten worden tijdelijk niet bijgewerkt. Verbinding wordt opnieuw geprobeerd.', true);
  } finally { syncing = false; }
}

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const choiceText = indices => indices.map(index => letters[index]).join(' · ');
const typeLabel = type => ({ single: 'Kies één antwoord', multi: 'Meerdere antwoorden mogelijk', order: 'Tik de stappen in de juiste volgorde' })[type];

function correctOptions(question) {
  const correct = trainerKeys?.[question.id] ?? question.correct;
  return question.type === 'order' ? correct?.slice(0, 1) : correct;
}

const scorePercent = new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 1 });
const scoreText = score => `${score.points} / ${score.total} (${scorePercent.format(score.percent)}%)`;

function questionOverview(data, selected, reviewing, knowledgeReady) {
  return `<div class="table-wrap" tabindex="0" role="region" aria-label="Overzicht van alle vragen">
    <table class="question-overview">
      <thead><tr>${reviewing ? '' : '<th scope="col">Selectie</th>'}<th scope="col">Vraag</th>
        <th scope="col">Beantwoord</th><th scope="col"><div class="distribution-header">
          <button id="toggle-answers" class="secondary" type="button" ${loadingKeys ? 'disabled' : ''}>
            ${trainerKeys ? 'Verberg goede antwoorden' : 'Toon goede antwoorden'}</button>
          <span>Antwoordverdeling</span></div></th><th scope="col">
          <div class="distribution-header"><button id="toggle-knowledge" class="secondary" type="button" aria-pressed="${showKnowledge}"
            ${knowledgeReady ? '' : 'disabled aria-describedby="knowledge-hint"'}>Kennisbeeld</button>
            ${knowledgeReady ? '' : '<small id="knowledge-hint" class="quiet">Zodra iedereen klaar is</small>'}</div>
        </th></tr></thead>
      <tbody>${data.questions.map(q => {
        const checked = selected.includes(q.id);
        const active = q.id === chosenQuestion;
        const highlights = correctOptions(q);
        return `<tr class="${active ? 'active-question' : ''}">
          ${reviewing ? '' : `<td><input id="select-q-${q.id}" type="checkbox" data-select-question="${q.id}"
            aria-label="Vraag ${q.id} selecteren voor nabespreking" ${checked ? 'checked' : ''}></td>`}
          <th scope="row"><button id="open-q-${q.id}" type="button" class="question-link" data-open-question="${q.id}"
            ${active ? 'aria-current="true"' : ''} ${reviewing && !checked && !active ? 'disabled' : ''}>${q.id}. ${esc(q.prompt)}</button>
            <small class="quiet">${esc(q.level)}</small></th>
          <td class="answered-count">${q.answered} / ${data.learners.length}</td>
          <td><div class="answer-counts">${q.counts.map((count, i) =>
            `<span class="answer-count ${highlights?.includes(i) ? 'correct' : ''}" aria-label="Optie ${letters[i]}, ${count} keer gekozen${highlights?.includes(i) ? ', juist' : ''}">${letters[i]} <b>${count}</b></span>`).join('')}</div>
            ${q.type === 'order' ? '<small class="quiet">Eerst gekozen stap</small>' : ''}</td>
          <td>${showKnowledge ? `<span class="knowledge-count">${q.correctCount} juist · ${q.answered - q.correctCount} onjuist</span>` : ''}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>`;
}

function learnerOverview(data) {
  if (!data.learners.length) return '<p class="quiet">Er hebben nog geen deelnemers meegedaan.</p>';
  return `<p class="quiet">✓ juist · ✗ onjuist · – nog open. Een pijl geeft de gekozen volgorde aan. Lopende scores zijn voorlopig.</p>
    <div class="table-wrap" tabindex="0" role="region" aria-label="Voortgang en antwoorden per deelnemer">
    <table class="learner-overview"><thead><tr><th scope="col">Deelnemer</th><th scope="col">Voortgang</th><th scope="col">Score</th>
      ${data.questions.map(q => `<th scope="col" title="${esc(q.prompt)}">V${q.id}</th>`).join('')}</tr></thead>
      <tbody>${data.learners.map((person, i) => `<tr>
        <th scope="row">${person.firstName ? `${esc(person.firstName)} <small class="quiet">${esc(person.alias)}</small>` : esc(person.alias)}</th>
        <td>${person.answered} / ${quiz.total}</td>
        <td>${person.score ? esc(scoreText(person.score)) : '–'}</td>
        ${data.questions.map(q => {
          const choice = q.answers[i];
          if (!choice?.answer) return '<td aria-label="Nog open">–</td>';
          const label = choice.right ? 'Juist' : 'Onjuist';
          return `<td><span class="answer-mark" role="img" aria-label="${label}">${choice.right ? '✓' : '✗'}</span>
            ${choice.answer.map(index => letters[index]).join(q.type === 'order' ? ' → ' : ' · ')}</td>`;
        }).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function paintResults(data) {
  const area = document.querySelector('#results');
  if (!area) return;
  const previous = area.querySelector('#learner-details')?.open;
  const focused = document.activeElement?.id;
  const reviewing = data.phase === 'review';
  const allQuestions = data.questions.map(q => q.id);
  const selected = allQuestions.filter(id => !trainer.selection || trainer.selection.includes(id));
  const reviewOrder = reviewing && !selected.includes(data.focus)
    ? allQuestions.filter(id => selected.includes(id) || id === data.focus)
    : selected;
  const currentIndex = reviewOrder.indexOf(data.focus);
  const question = data.questions.find(q => q.id === chosenQuestion) ?? data.questions[0];
  const highlights = correctOptions(question);
  const finished = data.learners.filter(person => person.answered === quiz.total).length;
  const knowledgeReady = finished > 0 && finished === data.learners.length;
  if (!knowledgeReady) showKnowledge = false;
  area.innerHTML = `<div class="numbers"><p><strong>${data.learners.length}</strong> aangemeld</p>
  <p><strong>${finished}</strong> klaar</p><p><strong>${data.learners.length - finished}</strong> bezig</p></div>
  <h3>Alle vragen</h3>
  <p class="quiet">${reviewing ? 'Nabespreking actief. De telefoons volgen deze vraag.' : trainerKeys ? 'Deelnemers werken op eigen tempo. De groene randen zijn alleen hier zichtbaar.' : 'Deelnemers werken op eigen tempo. De juiste antwoorden zijn verborgen.'}</p>
  ${questionOverview(data, reviewing ? reviewOrder : selected, reviewing, knowledgeReady)}
  ${reviewing ? `<div class="toolbar review-toolbar">
    <button id="previous-review" class="secondary" ${currentIndex <= 0 ? 'disabled' : ''}>Vorige vraag</button>
    <span class="quiet">Vraag ${currentIndex + 1} van ${reviewOrder.length} geselecteerd</span>
    <button id="next-review" class="secondary" ${currentIndex >= reviewOrder.length - 1 ? 'disabled' : ''}>Volgende vraag</button>
    <button id="reveal" class="primary">${data.reveal ? 'Verberg antwoord' : 'Toon goed antwoord'}</button>
    <button id="resume" class="secondary">Verder oefenen</button>
  </div>` : `<div class="toolbar review-toolbar">
    <button id="start-review" class="primary" ${selected.length ? '' : 'disabled'}>Start nabespreking (${selected.length})</button>
    <button id="toggle-selection" class="secondary">${selected.length ? 'Selectie wissen' : 'Selecteer alle vragen'}</button>
  </div>`}
  <details id="learner-details" ${previous ? 'open' : ''}><summary>Voortgang en antwoorden per deelnemer</summary>
  ${learnerOverview(data)}</details>
  <section class="question-detail" aria-labelledby="shown-question">
  <h3 id="shown-question">Vraag ${question.id}. ${esc(question.prompt)}</h3>
  <p class="quiet">${question.answered} / ${data.learners.length} beantwoord${question.type === 'order' ? ' · Verdeling van de eerste stap' : ''}${(showKnowledge || data.reveal) && question.answered ? ` · ${question.correctCount} juist · ${question.answered - question.correctCount} onjuist` : ''}</p>
  <ul class="distribution">${question.options.map((option, i) => `<li class="${highlights?.includes(i) ? 'correct' : ''}"><span class="letter">${letters[i]}</span>
  <span>${esc(option)}</span><strong aria-label="${question.counts[i]} keer gekozen">${question.counts[i]}</strong></li>`).join('')}</ul>
  ${question.feedback ? `<div class="feedback"><strong>Goed antwoord: ${choiceText(question.correct)}</strong><p>${esc(question.feedback)}</p></div>` : ''}
  </section>`;
  if (focused && area.contains(document.getElementById(focused))) document.getElementById(focused).focus({ preventScroll: true });

  function select(ids) {
    trainer.selection = ids;
    writeLocal(trainerStorage(), trainer);
    paintResults(data);
  }

  async function review(phase, focus, reveal = false) {
    if (busy) return;
    busy = true;
    try {
      await trainerCall('review', { method: 'POST', body: { phase, focus, reveal } });
      await syncTrainer();
    } catch (reason) { notice(reason.message, true); }
    finally { busy = false; }
  }

  for (const input of area.querySelectorAll('[data-select-question]')) {
    input.addEventListener('change', () => {
      const id = Number(input.dataset.selectQuestion);
      select(input.checked ? [...selected, id] : selected.filter(item => item !== id));
    });
  }
  for (const button of area.querySelectorAll('[data-open-question]')) {
    button.addEventListener('click', () => {
      const id = Number(button.dataset.openQuestion);
      if (reviewing) {
        if (id !== data.focus) void review('review', id);
      } else {
        chosenQuestion = id;
        paintResults(data);
        document.getElementById('shown-question')?.scrollIntoView({ block: 'nearest' });
      }
    });
  }
  listen('#toggle-knowledge', 'click', () => {
    if (!knowledgeReady) return;
    showKnowledge = !showKnowledge;
    paintResults(data);
  });
  listen('#toggle-answers', 'click', () => toggleTrainerAnswers());
  listen('#toggle-selection', 'click', () => select(selected.length ? [] : allQuestions));
  listen('#start-review', 'click', () => review('review', selected[0]));
  listen('#previous-review', 'click', () => review('review', reviewOrder[currentIndex - 1]));
  listen('#next-review', 'click', () => review('review', reviewOrder[currentIndex + 1]));
  listen('#reveal', 'click', () => review('review', data.focus, !data.reveal));
  listen('#resume', 'click', () => review('play', data.focus));
}

async function toggleTrainerAnswers() {
  if (loadingKeys || !trainerResults) return;
  if (trainerKeys) {
    trainerKeys = undefined;
    paintResults(trainerResults);
    return;
  }
  const session = trainer;
  loadingKeys = true;
  const button = document.getElementById('toggle-answers');
  if (button) button.disabled = true;
  try {
    const keys = await trainerCall('keys');
    if (trainer === session) trainerKeys = keys;
  } catch (reason) {
    if (trainer === session) notice(reason.message, true);
  } finally {
    if (trainer === session) {
      loadingKeys = false;
      paintResults(trainerResults);
      document.getElementById('toggle-answers')?.focus({ preventScroll: true });
    }
  }
}

function joinView(message = '') {
  app.innerHTML = hero(`Meedoen met <span>${fmt(quiz.code)}</span>`, esc(quiz.name), '') +
    `<section class="panel entry"><h2>Sessie ${esc(roomCode ?? '')}</h2><p>Je krijgt een deelnemersnummer. Beantwoord de acht vragen op je eigen tempo.</p>
    <div class="learner-name"><label for="first-name">Voornaam (optioneel)</label>
      <input id="first-name" name="given-name" autocomplete="given-name" maxlength="40" aria-describedby="first-name-hint">
      <p class="quiet" id="first-name-hint">Laat dit veld leeg als je alleen je deelnemersnummer wilt gebruiken. Je trainer ziet je ingevulde voornaam bij je score.</p></div>
    <button id="join" class="primary">Meedoen</button>${live}${homeLink}</section>`;
  if (message) notice(message, true);
  listen('#join', 'click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    notice('Verbinding maken…');
    if (!student) student = createToken();
    writeLocal(studentStorage(), student);
    try {
      await studentCall('join', { method: 'POST', body: { token: student, firstName: document.querySelector('#first-name').value.trim() } });
      const data = await studentCall('state');
      setStudent(data);
      launchPoll(syncStudent);
    } catch (reason) { notice(reason.message, true); button.disabled = false; }
  });
}

function setStudent(data) {
  const stage = data.phase === 'review' ? 'review' : Object.keys(data.answers).length + 1;
  const before = current && (current.phase === 'review' ? 'review' : Object.keys(current.answers).length + 1);
  const reviewChanged = data.phase === 'review' && (
    current?.focus !== data.focus || JSON.stringify(current?.correct) !== JSON.stringify(data.correct)
  );
  const scoreChanged = current?.score?.points !== data.score?.points;
  current = data;
  if (stage !== before) draft = [];
  if (stage !== before || reviewChanged || scoreChanged) {
    paintStudent();
    focusMain();
  } else notice('');
}

async function syncStudent() {
  if (syncing || !student) return;
  syncing = true;
  try {
    const data = await studentCall('state');
    if (!busy) setStudent(data);
  } catch (reason) {
    if ([403, 404].includes(reason.status)) {
      clearInterval(timer);
      writeLocal(studentStorage(), null);
      student = undefined;
      app.innerHTML = `<section class="panel entry"><h1>Sessie niet beschikbaar</h1><p>${esc(reason.message)}</p>${homeLink}</section>`;
    } else notice('Contact met de sessie is tijdelijk weg. Je opgeslagen antwoorden blijven bewaard.', true);
  } finally { syncing = false; }
}

function studentScore(score) {
  return score ? `<div class="student-score"><p>Jouw score</p><strong>${score.points} van ${score.total} punten</strong>
    <span>${scorePercent.format(score.percent)}%</span></div>` : '';
}

function paintStudent() {
  const completed = Object.keys(current.answers).length;
  const review = current.phase === 'review';
  const question = current.questions[review ? current.focus - 1 : completed];
  if (!question) {
    app.innerHTML = `<section class="panel entry"><p class="eyebrow">${fmt(quiz.code)} · ${esc(current.alias)}</p>
    <h1>Alle antwoorden zijn ontvangen</h1>${studentScore(current.score)}
    <p class="quiet">Elke juiste keuze levert één punt op. Een volledig juiste volgorde telt voor één punt.</p>
    <p>Laat deze pagina open voor de nabespreking.</p>${live}</section>`;
    return;
  }
  app.innerHTML = `<section class="panel quiz"><div class="progress-label"><span>${fmt(quiz.code)} · ${esc(current.alias)}</span>
    <span>${review ? 'Nabespreking' : `Vraag ${question.id} van ${quiz.total}`}</span></div>
    <progress max="${quiz.total}" value="${review ? question.id : completed}" aria-label="Voortgang"></progress>
    <h1>${esc(question.prompt)}</h1><p class="quiet">${review ? `Vraag ${question.id} · De trainer bepaalt wanneer het antwoord zichtbaar wordt.` : typeLabel(question.type)}</p>
    ${review ? studentScore(current.score) : ''}<div id="answers"></div>
    ${review ? '' : `<div class="question-actions"><button id="reset" class="secondary">Wis keuze</button><button id="save" class="primary">${completed === current.questions.length - 1 ? 'Afronden en score bekijken' : 'Antwoord opslaan'}</button></div>`}
    ${live}</section>`;
  paintOptions(question, review);
  if (review) {
    const yours = current.answers[question.id];
    const markup = current.correct
      ? `<div class="feedback"><strong>Goed antwoord: ${choiceText(current.correct)}</strong><p>${esc(current.feedback)}</p></div>`
      : '';
    document.querySelector('#answers').insertAdjacentHTML('beforeend', `<p class="quiet">${yours ? `Jouw antwoord: ${choiceText(yours)}` : 'Je hebt deze vraag nog niet beantwoord.'}</p>${markup}`);
    return;
  }
  listen('#reset', 'click', () => { draft = []; notice(''); paintOptions(question, false); document.querySelector('.option')?.focus(); });
  listen('#save', 'click', async event => {
    if (!draft.length) return;
    busy = true;
    event.currentTarget.disabled = true;
    const submitted = [...draft];
    notice('Antwoord versturen…');
    for (const button of document.querySelectorAll('.option, #reset')) button.disabled = true;
    try {
      await studentCall('answer', { method: 'POST', body: { id: question.id, answer: submitted } });
      const data = await studentCall('state');
      setStudent(data);
      if (data.phase === 'play' && !data.score) notice('Vorige antwoord ontvangen door de trainer.');
    } catch (reason) {
      notice(reason.message, true);
      paintOptions(question, false);
    } finally { busy = false; }
  });
}

function paintOptions(question, review, restore = null) {
  const list = document.querySelector('#answers');
  const chosen = review ? current.answers[question.id] ?? [] : draft;
  list.innerHTML = question.options.map((option, index) => {
    const selected = chosen.includes(index);
    const orderPosition = question.type === 'order' && selected ? chosen.indexOf(index) + 1 : null;
    const correct = review && current.correct?.includes(index);
    const correctPosition = question.type === 'order' && correct ? current.correct.indexOf(index) + 1 : null;
    const contents = `<span class="letter">${letters[index]}</span><span>${esc(option)}</span>${orderPosition ? `<span class="pill">Stap ${orderPosition}</span>` : ''}${correctPosition ? `<span class="pill">Juist: ${correctPosition}</span>` : ''}`;
    return review
      ? `<div class="option ${selected ? 'selected' : ''} ${correct ? 'correct' : ''}">${contents}</div>`
      : `<button type="button" class="option ${selected ? 'selected' : ''}" data-option="${index}" aria-pressed="${selected}">${contents}</button>`;
  }).join('');
  if (review) return;
  document.querySelector('#reset').disabled = draft.length === 0;
  document.querySelector('#save').disabled = question.type === 'order' ? draft.length !== question.options.length : draft.length === 0;
  for (const button of list.querySelectorAll('button')) button.addEventListener('click', () => {
    const index = Number(button.dataset.option);
    if (question.type === 'single') draft = [index];
    else if (draft.includes(index)) draft = draft.filter(value => value !== index);
    else draft = [...draft, index];
    notice('');
    paintOptions(question, false, index);
  });
  if (restore !== null) list.querySelector(`[data-option="${restore}"]`)?.focus();
}

async function init() {
  try {
    quiz = await request('/api/quiz');
    document.title = `Voorkennischeck ${fmt(quiz.code)} | Deltalinqs Training & Services`;
    footer.innerHTML = `<details><summary>Bronnen voor deze voorkennischeck</summary><ul>${quiz.sources.map(([label, url]) =>
      `<li><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a></li>`).join('')}</ul></details>`;
    if (trainerMode) {
      trainer = readLocal(trainerStorage());
      if (validRoom(trainer?.room) && typeof trainer.trainer === 'string') await trainerRoom();
      else trainerStart();
      return;
    }
    if (!roomCode) return home();
    if (!validRoom(roomCode)) {
      app.innerHTML = `<section class="panel entry"><h1>Ongeldige sessiecode</h1><p>Vraag de trainer om de QR-code van de actieve sessie.</p>${homeLink}</section>`;
      return;
    }
    student = readLocal(studentStorage());
    if (!student) return joinView();
    try {
      setStudent(await studentCall('state'));
      launchPoll(syncStudent);
    } catch (reason) { joinView(reason.status === 403 ? '' : reason.message); }
  } catch (reason) {
    app.innerHTML = `<section class="panel entry"><h1>De app is tijdelijk niet beschikbaar</h1><p>${esc(reason.message)}</p><a class="button secondary" href="">Opnieuw laden</a></section>`;
  }
}
void init();
