import { DurableObject } from 'cloudflare:workers';
import QRCode from 'qrcode/lib/browser.js';
import quiz from './quiz.json';
import previousQuestions from './questions-v1.json';
import questionsV2 from './questions-v2.json';
import questionsV3 from './questions-v3.json';

const lifetime = 6 * 60 * 60 * 1000;
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const error = (message, status) => json({ error: message }, status);
const token = (bytes = 24) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)),
  byte => byte.toString(16).padStart(2, '0')).join('');

const questionSets = { 1: previousQuestions, 2: questionsV2, 3: questionsV3, 4: quiz.questions };
const currentQuestionSet = 4;
const forParticipants = questions => questions.map(({ id, type, prompt, options }) => ({ id, type, prompt, options }));
const { code, name, summary, photoAlt, sources } = quiz;
const publicQuiz = { code, name, summary, photoAlt, sources, total: quiz.questions.length };

function asAnswers(value, question) {
  if (!Array.isArray(value) || new Set(value).size !== value.length ||
      value.some(index => !Number.isInteger(index) || index < 0 || index >= question.options.length)) return null;
  if (question.type === 'single' && value.length !== 1) return null;
  if (question.type === 'multi' && value.length < 1) return null;
  if (question.type === 'order' && value.length !== question.options.length) return null;
  return question.type === 'multi' ? [...value].sort((a, b) => a - b) : value;
}

function isCorrect(answer, question) {
  return JSON.stringify(answer) === JSON.stringify(asAnswers(question.correct, question));
}

function scoreFor(answers, questions) {
  let total = 0;
  let points = 0;
  for (const question of questions) {
    const answer = answers[question.id];
    if (question.type === 'multi') {
      total += question.correct.length;
      points += question.correct.filter(option => answer?.includes(option)).length;
    } else {
      total += 1;
      if (isCorrect(answer, question)) points += 1;
    }
  }
  return { points, total, percent: points / total * 100 };
}

async function bodyOf(request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4096) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    const result = JSON.parse(text + decoder.decode());
    return result && typeof result === 'object' && !Array.isArray(result) ? result : null;
  } catch {
    return null;
  }
}

function trainerView(room, students, questions) {
  const submitted = students.map(row => ({ alias: row.alias, firstName: row.first_name, answers: JSON.parse(row.answers) }));
  return {
    phase: room.phase, focus: room.focus, reveal: Boolean(room.reveal), expires: room.expires,
    learners: submitted.map(student => ({
      alias: student.alias, firstName: student.firstName, answered: Object.keys(student.answers).length,
      score: scoreFor(student.answers, questions),
    })),
    questions: questions.map(question => {
      const answers = submitted.map(student => {
        const answer = student.answers[question.id] ?? null;
        return { alias: student.alias, answer, right: answer === null ? null : isCorrect(answer, question) };
      });
      const answered = answers.filter(item => item.answer !== null);
      const counts = question.options.map((_, index) =>
        answered.filter(({ answer }) => question.type === 'order' ? answer[0] === index : answer.includes(index)).length);
      return {
        id: question.id, prompt: question.prompt, type: question.type, level: question.level, options: question.options,
        answered: answered.length, correctCount: answered.filter(item => item.right).length, counts, answers,
        ...(room.reveal && room.focus === question.id
          ? { correct: question.correct, feedback: question.feedback }
          : {}),
      };
    }),
  };
}

export class ClassRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS room (
      id INTEGER PRIMARY KEY CHECK(id=1), trainer TEXT NOT NULL, expires INTEGER NOT NULL,
      phase TEXT NOT NULL DEFAULT 'play', focus INTEGER NOT NULL DEFAULT 1, reveal INTEGER NOT NULL DEFAULT 0
    ); CREATE TABLE IF NOT EXISTS learners (
      id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE,
      alias TEXT NOT NULL, answers TEXT NOT NULL DEFAULT '{}', first_name TEXT NOT NULL DEFAULT ''
    );`);
    // Sessions started before this release keep their original questions and answer indices.
    if (!this.sql.exec('PRAGMA table_info(room)').toArray().some(column => column.name === 'question_set')) {
      this.sql.exec('ALTER TABLE room ADD COLUMN question_set INTEGER NOT NULL DEFAULT 1');
    }
    if (!this.sql.exec('PRAGMA table_info(learners)').toArray().some(column => column.name === 'first_name')) {
      this.sql.exec("ALTER TABLE learners ADD COLUMN first_name TEXT NOT NULL DEFAULT ''");
    }
  }

  async alarm() {
    this.sql.exec("DELETE FROM learners; DELETE FROM room;");
  }

  async fetch(request) {
    const { action, input, auth } = await request.json();
    const room = this.sql.exec('SELECT * FROM room WHERE id=1').toArray()[0];
    if (action === 'create') {
      if (room) return error('Sessiecode al in gebruik.', 409);
      const trainer = token();
      const expires = Date.now() + lifetime;
      this.sql.exec('INSERT INTO room (id, trainer, expires, question_set) VALUES (1, ?, ?, ?)', trainer, expires, currentQuestionSet);
      await this.ctx.storage.setAlarm(expires);
      return json({ trainer, expires }, 201);
    }

    if (!room || room.expires <= Date.now()) return error('Deze sessie is gesloten, verlopen of bestaat niet.', 404);
    const questions = questionSets[room.question_set];
    if (action === 'join') {
      if (room.phase !== 'play') return error('De nabespreking loopt. Gebruik je bestaande deelname of wacht op de trainer.', 409);
      if (typeof input?.token !== 'string' || !/^[a-f0-9]{48}$/.test(input.token)) return error('Ongeldige deelnamecode.', 400);
      const existing = this.sql.exec('SELECT alias FROM learners WHERE token=?', input.token).toArray()[0];
      if (existing) return json(existing);
      const size = this.sql.exec('SELECT COUNT(*) AS n FROM learners').one().n;
      if (size >= 100) return error('Deze sessie is vol.', 409);
      const alias = `Deelnemer ${String(size + 1).padStart(2, '0')}`;
      const firstName = typeof input.firstName === 'string' ? input.firstName.trim().replace(/\s+/gu, ' ').slice(0, 40) : '';
      this.sql.exec('INSERT INTO learners (token, alias, first_name) VALUES (?, ?, ?)', input.token, alias, firstName);
      return json({ alias }, 201);
    }

    if (['results','review','close','qr','keys'].includes(action)) {
      if (auth !== room.trainer) return error('Deze handeling is voor de trainer van deze sessie.', 403);
      if (action === 'close') {
        await this.ctx.storage.deleteAlarm();
        this.sql.exec("DELETE FROM learners; DELETE FROM room;");
        return json({ closed: true });
      }
      if (action === 'qr') return json({ allowed: true });
      if (action === 'keys') return json(Object.fromEntries(questions.map(q => [q.id, q.correct])));
      if (action === 'review') {
        const { phase, focus, reveal } = input ?? {};
        if (!['play','review'].includes(phase) || !Number.isInteger(focus) ||
            focus < 1 || focus > questions.length || typeof reveal !== 'boolean') return error('Ongeldige weergave.', 400);
        this.sql.exec('UPDATE room SET phase=?, focus=?, reveal=? WHERE id=1', phase, focus, Number(phase === 'review' && reveal));
        return json({ updated: true });
      }
      return json(trainerView(room, this.sql.exec('SELECT alias, first_name, answers FROM learners ORDER BY id').toArray(), questions));
    }

    const student = typeof auth === 'string'
      ? this.sql.exec('SELECT * FROM learners WHERE token=?', auth).toArray()[0]
      : null;
    if (!student) return error('Meld je eerst aan voor deze sessie.', 403);
    const answers = JSON.parse(student.answers);
    if (action === 'answer') {
      const question = questions.find(q => q.id === input?.id);
      const answer = question && asAnswers(input.answer, question);
      if (!answer) return error('Maak de gevraagde keuze voordat je verdergaat.', 400);
      if (JSON.stringify(answers[question.id]) === JSON.stringify(answer)) return json({ saved: true });
      if (room.phase !== 'play') return error('De trainer bespreekt de antwoorden. Wacht tot oefenen weer openstaat.', 409);
      if (answers[question.id]) return error('Dit antwoord is al opgeslagen.', 409);
      if (question.id !== Object.keys(answers).length + 1) return error('Beantwoord eerst de vorige vraag.', 409);
      answers[question.id] = answer;
      this.sql.exec('UPDATE learners SET answers=? WHERE id=?', JSON.stringify(answers), student.id);
      return json({ saved: true });
    }

    if (action !== 'state') return error('Onbekende actie.', 404);
    const question = questions[room.focus - 1];
    return json({
      phase: room.phase, focus: room.focus, alias: student.alias, answers,
      questions: forParticipants(questions),
      ...(Object.keys(answers).length === questions.length ? { score: scoreFor(answers, questions) } : {}),
      ...(room.phase === 'review' && room.reveal ? { correct: question.correct, feedback: question.feedback } : {}),
    });
  }
}

const actions = { join: 'POST', state: 'GET', answer: 'POST', results: 'GET', review: 'POST', close: 'POST', qr: 'GET', keys: 'GET' };
const sendRoom = (env, room, action, input = null, auth = null) =>
  env.ROOMS.get(env.ROOMS.idFromName(room)).fetch('https://class.internal/action', {
    method: 'POST', body: JSON.stringify({ action, input, auth }),
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname, origin } = url;
    if (pathname === '/trainer' || pathname === '/trainer/') return env.ASSETS.fetch(new Request(new URL('/', origin), request));
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (request.headers.has('origin') && request.headers.get('origin') !== origin) return error('Ongeldige herkomst.', 403);
    try {
      if (pathname === '/api/quiz' && request.method === 'GET') return json(publicQuiz);
      if (pathname === '/api/room' && request.method === 'POST') {
        for (let attempt = 0; attempt < 3; attempt++) {
          const room = token(4).toUpperCase();
          const result = await sendRoom(env, room, 'create');
          if (result.ok) return json({ room, ...await result.json() }, 201);
          if (result.status !== 409) return result;
        }
        return error('Kon geen sessiecode maken. Probeer opnieuw.', 503);
      }
      const match = pathname.match(/^\/api\/room\/([A-F0-9]{8})\/(\w+)$/);
      if (!match) return error('Onbekend adres.', 404);
      const [, room, action] = match;
      if (!Object.hasOwn(actions, action)) return error('Onbekend adres.', 404);
      if (request.method !== actions[action]) return error('Methode niet toegestaan.', 405);
      const auth = request.headers.get('authorization')?.replace(/^Bearer /, '');
      const input = request.method === 'POST' ? await bodyOf(request) : null;
      if (request.method === 'POST' && !input) return error('Ongeldige aanvraag.', 400);
      const result = await sendRoom(env, room, action, input, auth);
      if (action !== 'qr' || !result.ok) return result;
      const link = new URL('/', origin);
      link.searchParams.set('room', room);
      const svg = await QRCode.toString(link.href, { type: 'svg', margin: 4, errorCorrectionLevel: 'M' });
      return new Response(svg, { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' } });
    } catch (reason) {
      console.error(reason);
      return error('De verbinding met de sessie is tijdelijk niet beschikbaar. Probeer opnieuw.', 503);
    }
  },
};
