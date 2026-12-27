import { renderRich } from './rich-text.js';
import { drawPage } from './page-image.js';
import { sizePanel } from './side-panel.js';
import { findPassages, passageAt } from './passages.js';
import { contextFor, placeOf, readMap, readRecord, saidByReader, splitAnswer } from './study.js';

/** Study mode: the paper one passage at a time. The reader tries it, ChatGPT explains,
 * and the reader chooses what to go deeper into or moves on. The conversation is kept
 * in Margin's folder, one file per PDF. It never changes the PDF or its marks.
 * `doc` is the open document; see app.js. */
export function createStudy({ assistant, doc, toast, onLayout, onOpen }) {
  const $ = id => document.getElementById(id);
  const panel = $('studyPanel'), handle = $('studyResize');
  let shown = false, session = null, running = null, mapping = null, opening = 0;
  const fitWidth = sizePanel({ panel, handle, store: 'margin:study-width', onLayout });
  const say = message => { $('studyMessage').textContent = message; };
  const make = (tag, className, content) => Object.assign(document.createElement(tag), { className, ...(content === undefined ? {} : { textContent: content }) });
  const passage = () => session?.passages[session.at];
  const turnsHere = () => session.record.turns.filter(t => session.turnPlace(t) === session.at);

  // ---- Keeping the conversation
  let saving = Promise.resolve();
  function keep(of = session) {
    of.record.rev = Math.max(Date.now(), of.record.rev + 1);
    const body = JSON.stringify(of.record);
    saving = saving.then(() => doc.save(of.key, body)).catch(() => { if (of === session) say('This conversation could not be saved. Margin will try again after the next step.'); });
    return saving;
  }

  // ---- Opening and closing
  async function open() {
    if (!doc.key()) return;
    shown = true;
    onOpen();
    panel.hidden = handle.hidden = false;
    $('studyButton').classList.add('active');
    $('studyButton').setAttribute('aria-pressed', 'true');
    fitWidth();
    onLayout();
    if (session?.key === doc.key()) { render(); return doc.paint(); }
    const turn = ++opening, key = doc.key();
    session = null;
    render();
    try {
      const [saved, pages] = await Promise.all([doc.load(key), doc.geometry()]);
      if (turn !== opening || key !== doc.key()) return;
      const passages = findPassages(pages), record = readRecord(saved), places = new Map();
      record.name = doc.title();
      session = { key, passages, record, at: record.at ? placeOf(passages, record.at) : 0,
        turnPlace(t) { if (!places.has(t.passage)) places.set(t.passage, placeOf(passages, t.passage)); return places.get(t.passage); } };
      fillSections();
      render();
      if (record.started) { if (shown) await doc.show(passage()); if (!record.map) void makeMap(); }
    } catch (error) { if (turn === opening) $('studyIntroText').textContent = `This paper could not be prepared: ${error.message || 'unknown problem'}.`; }
  }
  function close() {
    if (!shown) return;
    shown = false;
    panel.hidden = handle.hidden = true;
    $('studyButton').classList.remove('active');
    $('studyButton').setAttribute('aria-pressed', 'false');
    onLayout();
    doc.paint();
  }
  /** The document is being closed: what has arrived is kept with it. */
  function release() {
    opening++;
    running?.controller.abort();
    mapping?.controller.abort();
    close();
    session = null;
    for (const id of ['studyThought', 'studyAsk', 'studyGuess']) $(id).value = '';
    say('');
  }

  // ---- Drawing the panel
  function fillSections() {
    const sections = [];
    session.passages.forEach((p, i) => { if (!i || p.section !== session.passages[i - 1].section) sections.push([p.section || `Page ${p.page + 1}`, i]); });
    $('studySection').replaceChildren(...sections.map(([name, i]) => new Option(name.slice(0, 90), i)));
  }
  let drawn = '';
  function render() {
    const ready = Boolean(session), { signedIn, pending } = assistant.state(), started = ready && session.record.started, here = passage();
    $('studySignIn').hidden = signedIn;
    $('studyContinue').disabled = pending;
    $('studyContinue').textContent = pending ? 'Finish signing in on the OpenAI tab…' : 'Continue with ChatGPT';
    $('studyIntro').hidden = started;
    if (!started) $('studyIntroText').textContent = ready
      ? `Read this paper with a tutor: ${session.passages.length} short passages. You try each one first. Then ChatGPT explains it, and you choose what to go deeper into. To begin, it reads the paper once.`
      : 'Finding the passages of this paper…';
    $('studyStart').hidden = !ready;
    $('studyStart').disabled = !signedIn;
    $('studyFlow').hidden = !started;
    if (!started) { $('studyWhere').textContent = ''; $('studyPrevious').disabled = $('studyNextPassage').disabled = true; return renderControls(); }
    const { passages, at, record } = session, main = passages.filter(p => !p.appendix), turns = turnsHere();
    $('studyWhere').textContent = here.appendix ? `Appendix passage ${at + 1 - main.length} of ${passages.length - main.length}` : `Passage ${at + 1} of ${main.length}`;
    $('studyPrevious').disabled = !at;
    $('studyNextPassage').disabled = at === passages.length - 1;
    $('studyDone').max = main.length;
    $('studyDone').value = main.filter(p => record.done.includes(p.id)).length;
    $('studySection').value = [...$('studySection').options].map(o => Number(o.value)).filter(i => i <= at).at(-1) ?? 0;
    $('studyExcerpt').textContent = here.text ? `p. ${here.page + 1} · ${here.text.slice(0, 140)}${here.text.length > 140 ? '…' : ''}` : `Page ${here.page + 1}`;
    const signature = `${session.key} ${here.id} ${turns.map(t => t.id)}`;
    if (signature !== drawn) {
      drawn = signature;
      $('studyTurns').replaceChildren(...turns.map(drawTurn));
    }
    const busy = running?.session === session, last = turns.at(-1), reading = !turns.length;
    const waiting = busy && running.at === at;
    $('studyDraftBox').hidden = !waiting;
    $('studyRead').hidden = !reading || waiting;
    $('studyLook').textContent = record.map?.look?.[here.id] || (here.caption ? 'What is this meant to show you, and does it?' : 'What is this passage claiming, and why should you believe it?');
    $('studyChoose').hidden = reading || waiting;
    // Choices from every explanation here stay until they are used.
    const used = new Set(turns.filter(t => t.kind === 'topic').map(t => t.ask)), topics = new Map();
    for (const t of turns) for (const topic of t.topics) if (!used.has(topic.label)) topics.set(topic.label, topic);
    $('studyTopics').replaceChildren(...[...topics.values()].slice(-5).map(topic => {
      const button = make('button', 'study-topic', topic.label);
      button.onclick = () => void step('topic', { ask: topic.label, quote: topic.quote });
      button.onpointerenter = button.onfocus = () => { if (topic.quote) doc.quote(here, topic.quote); };
      button.onpointerleave = button.onblur = () => doc.quote(here, null);
      return button;
    }));
    $('studyMore').hidden = !topics.size;
    const predict = last?.predict && !session.skipped?.has(last.id) ? last.predict : null;
    $('studyPredict').hidden = !predict;
    $('studyPredictText').textContent = predict?.question || '';
    $('studyNext').textContent = at === passages.length - 1 ? 'Finish' : 'Next passage →';
    for (const button of $('studyFlow').querySelectorAll('[data-asks]')) button.disabled = busy || !signedIn;
    for (const button of $('studyTopics').children) button.disabled = busy || !signedIn;
    renderControls();
    moved();
  }
  function renderControls() {
    $('studyControls').hidden = !assistant.state().signedIn;
    const failed = session?.record.started && !session.record.map && !mapping && session.mapFailed;
    $('studyMap').hidden = !mapping && !failed;
    $('studyMapText').textContent = mapping ? 'Reading the whole paper once, to know what builds on what. You can start already.' : failed || '';
    $('studyMapRetry').hidden = Boolean(mapping) || !failed;
  }
  function drawTurn(turn) {
    const node = make('article', 'study-turn'), answer = make('div', 'answer-view');
    if (!['read', 'stuck'].includes(turn.kind) || turn.thought) node.append(make('p', 'study-said', turn.kind === 'predict' ? `${turn.question}\nYou: ${turn.ask}` : turn.kind === 'sentence' ? `“${turn.ask}”` : turn.thought || turn.ask));
    void renderRich(answer, turn.text);
    node.append(answer);
    if (turn.cut) node.append(make('p', 'study-note', 'This answer was cut short.'));
    return node;
  }

  // ---- Moving through the paper
  async function goTo(at, focus = true) {
    if (!session || at < 0 || at >= session.passages.length) return;
    session.at = at;
    session.record.at = passage().id;
    for (const id of ['studyThought', 'studyAsk', 'studyGuess']) $(id).value = '';
    say('');
    void keep();
    render();
    panel.scrollTop = 0;
    if (focus) await doc.show(passage()); else doc.paint();
  }
  function next() {
    const { record, at, passages } = session, { id, appendix } = passage();
    if (!record.done.includes(id)) record.done.push(id);
    if (at === passages.length - 1) { void keep(); render(); toast('That was the last passage.'); return; }
    if (!appendix && passages[at + 1].appendix) toast('That was the main paper. The appendix follows, if you want it.');
    void goTo(at + 1);
  }
  /** The reading place changed: say so when the end of the passage has been reached. */
  function moved() {
    if (!shown || !session?.record.started || $('studyRead').hidden) return;
    const here = doc.here(), end = passage().parts.at(-1);
    $('studyRead').classList.toggle('reached', Boolean(here && end && (here.page > end.page || (here.page === end.page && here.item >= end.to))));
  }

  // ---- Asking
  const choice = () => ({ model: $('studyModel').value, effort: $('studyEffort').value });
  function used(tokens) {
    const { today } = assistant.addUsage(tokens);
    $('studyUsage').textContent = `${tokens ? `Last step: ${tokens.total.toLocaleString()} tokens · ` : ''}Margin today: ${today.toLocaleString()} tokens`;
  }
  /** Reads the whole paper once: what it claims, its symbols, and which ideas each passage needs. */
  async function makeMap() {
    const of = session;
    if (mapping || !of || of.record.map || !assistant.state().signedIn || !of.passages.some(p => p.text)) return;
    const run = mapping = { controller: new AbortController() };
    let answer = '', failure = '';
    of.mapFailed = '';
    render();
    try {
      const tokens = await assistant.study({ kind: 'map', title: doc.title(), ...choice(),
        passages: of.passages.map((p, number) => ({ number, section: p.section, text: p.text })),
        look: of.passages.flatMap((p, i) => p.appendix ? [] : [i]).slice(0, 150),
      }, { signal: run.controller.signal, onText: piece => { answer += piece; }, onNotice() {} });
      used(tokens);
      of.record.map = readMap(answer, of.passages);
      if (of.record.map) void keep(of); else failure = 'ChatGPT’s overview of the paper could not be read. Explanations still work, with less context.';
    } catch (error) { if (!run.controller.signal.aborted) failure = `The overview of the paper was not made: ${error.message}`; }
    if (mapping === run) mapping = null;
    of.mapFailed = failure;
    if (session === of) render();
  }
  async function step(kind, { ask = '', quote = '', ...more } = {}) {
    if (running || !session) return;
    const of = session, at = of.at, here = passage(), thought = ['read', 'stuck'].includes(kind) ? $('studyThought').value.trim() : '';
    const run = running = { session: of, at, controller: new AbortController() }, { signal } = run.controller, draft = $('studyDraft'), { model, effort } = choice();
    let answer = '', cut = false, tokens = null, timer = 0;
    say('');
    draft.textContent = 'Thinking…';
    doc.quote(here, null);
    render();
    $('studyDraftBox').scrollIntoView({ block: 'nearest' });
    const paint = () => { timer ||= setTimeout(() => { timer = 0; if (running === run) void renderRich(draft, splitAnswer(answer).text || 'Thinking…', { done: false }); }, 120); };
    try {
      const images = [];
      // Signs in equations and figures are lost in the text, so ChatGPT sees those pages.
      if (here.visual || ['sentence', 'ask'].includes(kind) && !here.text) {
        for (const page of [...new Set([here.page, ...here.parts.map(p => p.page)])].slice(0, 2)) {
          if (signal.aborted) break;
          const canvas = await drawPage(doc.pdf(), page + 1, 1500);
          images.push({ number: page + 1, image: canvas.toDataURL('image/jpeg', .8) });
          canvas.width = canvas.height = 0;
        }
      }
      signal.throwIfAborted();
      tokens = await assistant.study({ kind, ask, quote, thought, ...more, title: of.record.name, model, effort, images, questions: doc.questions(here.page),
        ...contextFor({ passages: of.passages, turns: of.record.turns, map: of.record.map, at }) },
      { signal, onText: piece => { answer += piece; paint(); }, onNotice: say });
      used(tokens);
    } catch (error) {
      cut = true;
      if (!signal.aborted) { say(error.message); void assistant.refresh(); }
    }
    clearTimeout(timer);
    draft.richTurn = (draft.richTurn || 0) + 1; // Drops a late repaint.
    draft.textContent = '';
    running = null;
    const { text, topics, predict } = splitAnswer(answer);
    if (text) {
      of.record.turns.push({ id: `${Date.now().toString(36)}${of.record.turns.length}`, passage: here.id, kind, ask, ...(quote ? { quote } : {}), ...(thought ? { thought } : {}), ...more, text, topics, predict, time: Date.now(), model, effort, ...(cut ? { cut } : {}) });
      void keep(of);
      if (session === of) for (const [id, kinds] of [['studyThought', ['read', 'stuck']], ['studyAsk', ['ask']], ['studyGuess', ['predict']]]) if (kinds.includes(kind)) $(id).value = '';
    } else if (!cut) say('ChatGPT sent an empty answer. Try again.');
    if (session !== of) return;
    render();
    if (text && shown && of.at === at) $('studyTurns').lastElementChild?.scrollIntoView({ block: 'start' });
  }

  // ---- Controls
  $('studyButton').onclick = () => { if (shown) close(); else void open(); };
  $('studyClose').onclick = () => { close(); doc.focus(); };
  $('studyContinue').onclick = () => void assistant.signIn();
  $('studyStart').onclick = () => {
    session.record.started = true;
    void makeMap();
    void goTo(session.at);
  };
  $('studyPrevious').onclick = () => void goTo(session.at - 1);
  $('studyNextPassage').onclick = () => void goTo(session.at + 1);
  $('studySection').onchange = e => void goTo(Number(e.target.value));
  $('studyHere').onclick = () => { const here = doc.here(); if (here) void goTo(passageAt(session.passages, here.page, here.item), false); };
  $('studyExcerpt').onclick = () => void doc.show(passage());
  $('studyIRead').onclick = () => void step('read');
  $('studyStuck').onclick = () => void step('stuck');
  $('studyStop').onclick = () => running?.controller.abort();
  $('studyMapRetry').onclick = () => void makeMap();
  $('studyNext').onclick = next;
  $('studySentence').onclick = () => {
    const sentence = doc.sentence();
    if (sentence) void step('sentence', { ask: sentence }); else toast('Choose a sentence on the page first.');
  };
  const send = () => { const ask = $('studyAsk').value.trim(); if (ask) void step('ask', { ask }); else $('studyAsk').focus(); };
  const check = () => {
    const ask = $('studyGuess').value.trim(), { predict } = turnsHere().at(-1) ?? {};
    if (!ask) $('studyGuess').focus(); else if (predict) void step('predict', { ask, question: predict.question, expected: predict.answer });
  };
  $('studySend').onclick = send;
  $('studyCheck').onclick = check;
  $('studySkip').onclick = () => { (session.skipped ||= new Set()).add(turnsHere().at(-1).id); render(); };
  for (const [id, action] of [['studyAsk', send], ['studyGuess', check]]) $(id).addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    if (!running) action();
  });
  panel.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    $('studyClose').click();
  });
  assistant.choices({ model: $('studyModel'), effort: $('studyEffort'), store: 'margin:study' });
  assistant.onChange(() => {
    $('studyButton').hidden = !assistant.state().available;
    if (!shown) return;
    render();
    if (session?.record.started && !session.mapFailed) void makeMap();
  });
  return { open, close, release, moved, settled: () => saving, get passage() { return shown && session?.record.started ? passage() : null; } };
}
