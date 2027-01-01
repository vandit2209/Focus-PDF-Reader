import { renderRich } from './rich-text.js';
import { drawPage } from './page-image.js';
import { sizePanel } from './side-panel.js';
import { stoppable } from './stoppable.js';
import { findPassages, passageAt } from './passages.js';
import { addNotes, eventsOf, forget, ideaKey, levelsOf, namesFor, notesDue, notesRequest, overviewOf, readGroups, readSigns, readSpots, readTopics, readerFor, shakyIn, spotsDue, unsorted } from './study-progress.js';
import { conceptsAt, contextFor, placeOf, readMap, readRecord, saidByReader, showVersion, skillOf, splitAnswer } from './study.js';

const AT_ONCE = 40, BEFORE = 4, AFTER = 12; // Pages: a longer PDF opens with those around the reader, and the others follow.
const UNDO_FOR = 10000; // Milliseconds a removed question can be brought back.

/** Study mode: the paper one passage at a time. The reader tries it, ChatGPT or Claude explains,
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
  /** Asking something comes before or after; only these two explain the passage itself. */
  const explained = turns => turns.some(t => ['read', 'stuck'].includes(t.kind));
  const turnsHere = () => session.record.turns.filter(t => session.turnPlace(t) === session.at);

  // ---- Keeping the conversation
  let saving = Promise.resolve();
  function keep(of = session) {
    shareEvents(of);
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
      const [saved, known] = await Promise.all([doc.load(key), doc.topics().catch(() => null)]);
      if (turn !== opening || key !== doc.key()) return;
      const record = readRecord(saved), near = pageOf(record.at), places = new Map();
      let long = doc.pdf().numPages > AT_ONCE, pages = await (long ? doc.geometry(near - BEFORE, near + AFTER) : doc.geometry()), passages = findPassages(pages);
      if (long && !passages.length) { long = false; passages = findPassages(pages = await doc.geometry(0, Infinity, pages)); } // Only references there, perhaps.
      if (turn !== opening || key !== doc.key()) return;
      record.name = doc.title();
      // An id says where its passage stands (page:item), so the order of the paper is known without a list of all passages.
      session = { key, passages, record, whole: !long, at: record.at ? placeOf(passages, record.at) : 0, places,
        turnPlace(t) {
          if (!this.whole && !pages[pageOf(t.passage)]) return -1; // On a page that is still to be read.
          if (!places.has(t.passage)) places.set(t.passage, placeOf(this.passages, t.passage));
          return places.get(t.passage);
        } };
      if (known) learnt = readTopics(known);
      const last = record.turns.at(-1);
      if (record.started && last && Date.now() - last.time > BREAK) session.recap = {};
      shareEvents(session);
      fillSections();
      render();
      const own = session;
      if (long) void readRest(own, pages);
      if (record.started) { if (shown) await doc.show(passage()); if (session !== own) return; if (record.map) void findSpots(); else void makeMap(); }
    } catch (error) { if (turn === opening) $('studyIntroText').textContent = `This paper could not be prepared: ${error.message || 'unknown problem'}.`; }
  }
  const pageOf = id => Number(id?.split(':')[0]) || 0;
  /** A long PDF: the reader can begin while the other pages are read. Asking waits for them, because it needs the whole order. */
  async function readRest(of, near) {
    try {
      const passages = findPassages(await doc.geometry(0, Infinity, near));
      if (session !== of) return;
      const { id } = passage() ?? {};
      of.passages = passages;
      of.whole = true;
      of.places.clear();
      of.at = id ? placeOf(passages, id) : 0;
      fillSections();
      render();
      if (shown) doc.paint();
      if (!of.record.started) return;
      if (of.record.map) void findSpots(); else void makeMap();
    } catch (error) {
      if (session !== of) return;
      of.failed = true;
      reportError(error);
      say('The rest of this PDF could not be read. Close it and open it again to ask questions.');
    }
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
    running = null; // The next paper does not wait for it.
    mapping?.controller.abort();
    for (const job of Object.values(jobs)) job.controller.abort();
    close();
    session = null;
    view = 'read';
    for (const id of ['studyThought', 'studyAsk', 'studyGuess']) $(id).value = '';
    say('');
  }

  // ---- Drawing the panel
  function fillSections() {
    const sections = [];
    session.passages.forEach((p, i) => { if (!i || p.section !== session.passages[i - 1].section) sections.push([p.section || `Page ${p.page + 1}`, i]); });
    $('studySection').replaceChildren(...sections.map(([name, i]) => new Option(name.slice(0, 90), i)));
  }
  let drawn = '', view = 'read', readingAt = 0;
  /** The panel shows one of three views: the passage, what the reader knows, and the settings. */
  function show(next) {
    if (view === 'read') readingAt = $('studyBody').scrollTop;
    view = next;
    render();
    $('studyBody').scrollTop = view === 'read' ? readingAt : 0;
  }
  function renderViews() {
    const started = Boolean(session?.record.started), { signedIn } = assistant.state(), open = { read: true, know: started, settings: signedIn };
    if (!open[view]) view = 'read';
    for (const tab of $('studyTabs').children) {
      tab.hidden = !open[tab.dataset.view];
      tab.setAttribute('aria-selected', String(tab.dataset.view === view));
      tab.tabIndex = tab.dataset.view === view ? 0 : -1;
    }
    $('studyTabs').hidden = !signedIn && !started;
    $('studyRest').hidden = view !== 'read';
    $('studyKnow').hidden = view !== 'know';
    $('studyControls').hidden = view !== 'settings';
    $('studyFoot').hidden = view !== 'read' || !started;
  }
  /** One part that fails is reported and does not take the others, or the buttons, with it. */
  function safely(draw) {
    try { draw(); return true; } catch (error) { reportError(error); return false; }
  }
  function render() {
    if (!safely(drawPanel)) say('Something went wrong in this panel. Close the PDF and open it again; the conversation is kept.');
  }
  function drawPanel() {
    const ready = Boolean(session), { signedIn, looking } = assistant.state(), started = ready && session.record.started, here = passage();
    $('studySignIn').hidden = signedIn || looking;
    $('studyWho').hidden = !signedIn;
    $('studyIntro').hidden = started;
    if (!started) $('studyIntroText').textContent = ready
      ? `Read this paper with a tutor${session.whole ? `: ${session.passages.length} short passages` : ', in short passages'}. You try each one first. Then ${signedIn ? tutor() : 'your tutor'} explains it, and you choose what to go deeper into. To begin, it reads the paper once.`
      : 'Finding the passages of this paper…';
    $('studyStart').hidden = !ready;
    $('studyStart').disabled = !signedIn;
    $('studyFlow').hidden = !started;
    if (!started) { $('studyWhere').textContent = ''; $('studyPrevious').disabled = $('studyNextPassage').disabled = true; return renderControls(); }
    const { passages, at, record, whole } = session, main = passages.filter(p => !p.appendix), turns = turnsHere();
    $('studyWhere').textContent = !whole ? `Page ${here.page + 1} · ${session.failed ? 'not all pages read' : 'reading the other pages…'}` : here.appendix ? `Appendix passage ${at + 1 - main.length} of ${passages.length - main.length}` : `Passage ${at + 1} of ${main.length}`;
    $('studyPrevious').disabled = $('studyBack').disabled = !at;
    $('studyHere').disabled = !whole;
    $('studyDone').hidden = !whole;
    $('studyNextPassage').disabled = at === passages.length - 1;
    $('studyDone').max = main.length;
    $('studyDone').value = main.filter(p => record.done.includes(p.id)).length;
    $('studySection').value = [...$('studySection').options].map(o => Number(o.value)).filter(i => i <= at).at(-1) ?? 0;
    $('studyExcerpt').textContent = here.text ? `p. ${here.page + 1} · ${here.text.slice(0, 140)}${here.text.length > 140 ? '…' : ''}` : `Page ${here.page + 1}`;
    for (const part of [renderLevels, renderSpots, renderRecap]) safely(part);
    const signature = `${session.key} ${here.id} ${turns.map(t => `${t.id}/${t.version || 0}`)} ${session.removed?.turn.id ?? ''}`;
    if (signature !== drawn) {
      drawn = signature;
      $('studyTurns').replaceChildren(...turns.map(drawTurn));
      if (session.removed) $('studyTurns').insertBefore(drawRemoved(), $('studyTurns').children[session.removed.place] ?? null);
    }
    const busy = running?.session === session, last = turns.at(-1), reading = !explained(turns);
    const waiting = busy && running.at === at;
    $('studyDraftBox').hidden = !waiting;
    $('studyRead').hidden = !reading || waiting;
    $('studyLook').textContent = record.map?.look?.[here.id] || (here.caption ? 'What is this meant to show you, and does it?' : 'What is this passage claiming, and why should you believe it?');
    $('studyChoose').hidden = !turns.length || waiting;
    // Choices from every explanation here stay until they are used.
    const used = new Set(turns.filter(t => ['topic', 'sentence'].includes(t.kind)).map(t => t.ask)), offered = new Map();
    for (const t of turns) for (const topic of t.topics) if (!used.has(topic.label)) offered.set(topic.label, topic);
    const choices = [...offered.values()].slice(-5);
    $('studyTopics').replaceChildren(...choices.map(topic => {
      const button = make('button', 'study-topic', topic.label);
      button.onclick = () => void step('topic', { ask: topic.label, quote: topic.quote });
      return pointing(button, topic.quote);
    }));
    $('studyMore').hidden = !choices.length;
    const shaky = adapting() ? shakyIn({ passages, map: record.map, at, topics: learnt }).filter(i => !used.has(i.name)) : [];
    $('studyShaky').replaceChildren(...shaky.map(({ name, value, quote }) => {
      const button = make('button', 'study-topic', name);
      button.title = `You seem to be at ${value}% here`;
      button.dataset.asks = '';
      button.onclick = () => void step('topic', { ask: name, quote });
      return pointing(button, quote);
    }));
    $('studyShakyBox').hidden = !shaky.length;
    const tricky = spotsHere().filter(s => !used.has(s.quote));
    $('studyTricky').replaceChildren(...tricky.map(({ quote, why }) => {
      const button = make('button', 'study-topic', why);
      button.dataset.asks = '';
      button.onclick = () => void step('sentence', { ask: quote });
      return pointing(button, quote);
    }));
    $('studyTrickyBox').hidden = !tricky.length;
    const predict = last?.predict && !session.skipped?.has(last.id) ? last.predict : null;
    $('studyPredict').hidden = !predict;
    $('studyPredictText').textContent = predict?.question || '';
    const ends = at === passages.length - 1;
    $('studyNext').textContent = ends && whole ? 'Finish' : 'Next passage →';
    $('studyNext').disabled = ends && !whole;
    $('studyNext').classList.toggle('study-main', !reading);
    $('studyNext').title = turns.length ? '' : 'Skip this passage for now. It is not counted as finished';
    for (const button of panel.querySelectorAll('[data-asks]')) button.disabled = busy || !signedIn || !whole;
    for (const button of $('studyTurns').querySelectorAll('[data-edits]')) button.disabled = busy;
    for (const button of $('studyTopics').children) button.disabled = busy || !signedIn || !whole;
    renderControls();
    moved();
  }
  function renderControls() {
    renderViews();
    const failed = session?.record.started && !session.record.map && !mapping && session.mapFailed;
    $('studyMap').hidden = !mapping && !failed;
    $('studyMapText').textContent = mapping ? 'Reading the whole paper once, to know what builds on what. You can start already.' : failed || '';
    $('studyMapRetry').hidden = Boolean(mapping) || !failed;
  }
  // ---- What the reader knows, over all papers
  let learnt = readTopics(null), unsent = {}, levelsDrawn = '';
  const adapting = () => $('studyAdapt').checked, helping = () => $('studyHelp').checked;
  /** Keeps a change to the topics file. What could not be saved goes along with the next change. */
  function addTopics(update) {
    for (const [part, values] of Object.entries(update)) {
      Object.assign(learnt[part], values);
      unsent[part] = { ...unsent[part], ...values };
    }
    const sending = unsent;
    unsent = {};
    saving = saving.then(() => doc.addTopics(sending)).catch(() => { for (const [part, values] of Object.entries(sending)) unsent[part] = { ...values, ...unsent[part] }; });
  }
  /** This paper's share of the topics file follows its conversation. */
  function shareEvents(of) {
    if (!adapting()) return;
    const id = doc.id(of.key), events = eventsOf(of.record.turns), had = learnt.papers[id];
    if (JSON.stringify(events) !== JSON.stringify(had?.events ?? [])) addTopics({ papers: { [id]: { title: of.record.name, events } } });
  }
  /** One idea with its level, 0 to 100, which the reader can move. */
  function drawLevel({ name, value }, note) {
    const row = make('label', `study-level${value === null ? ' unknown' : ''}`), title = make('span', '', name), slider = make('input'), shown = make('output');
    if (note) title.append(make('small', '', note));
    Object.assign(slider, { type: 'range', min: 0, max: 100, value: value ?? 35 });
    slider.setAttribute('aria-label', `How well I know ${name}`);
    const show = known => { shown.textContent = known ? `${slider.value}%` : '?'; shown.title = known ? '' : 'Not known yet'; };
    show(value !== null);
    slider.oninput = () => show(true);
    // The reader's word counts from now on; later answers move on from it.
    slider.onchange = () => setLevel(name, Number(slider.value));
    row.append(title, slider, shown);
    return row;
  }
  function setLevel(name, value) {
    addTopics({ sets: { [ideaKey(name)]: { name, value, time: Date.now() } } });
    const label = document.activeElement?.type === 'range' ? document.activeElement.getAttribute('aria-label') : '';
    if (session) render();
    if ($('topicsDialog').open) drawTopics();
    // Redrawn, the slider in use goes on taking arrow keys.
    if (label) [...($('topicsDialog').open ? $('topicsList') : $('studyLevelsList')).querySelectorAll('input')].find(i => i.getAttribute('aria-label') === label)?.focus({ preventScroll: true });
  }
  /** The ideas of this passage, then the others met in this paper. */
  function renderLevels() {
    if (!adapting()) {
      levelsDrawn = $('studyLevelsShort').textContent = '';
      $('studyLevelsList').replaceChildren();
      $('studyKnowNote').textContent = 'Margin is not following what you know. Turn on “Adapt to what I know” in Settings.';
      return;
    }
    const { record, passages, at, key } = session, known = levelsOf(learnt), rows = new Map(), id = doc.id(key);
    const names = [...conceptsAt({ passages, map: record.map, at }).map(c => c.name), ...turnsHere().flatMap(t => t.ideas || []), ...[...known.values()].filter(k => k.papers.has(id) && k.value !== null).map(k => k.name)];
    for (const name of names) if (!rows.has(ideaKey(name))) rows.set(ideaKey(name), { name, value: known.get(ideaKey(name))?.value ?? null });
    const all = [...rows.values()], sure = all.map(r => r.value).filter(v => v !== null);
    $('studyLevelsShort').textContent = sure.length ? `${Math.round(sure.reduce((a, b) => a + b) / sure.length)}%` : '';
    $('studyKnowNote').textContent = !all.length ? 'The ideas of this passage appear here once your tutor has read the paper.'
      : `The ideas behind this passage, and others you met in this paper. ${sure.length < all.length ? 'A “?” fills in as you answer Predict questions. ' : ''}Move a slider if it is wrong.`;
    const signature = JSON.stringify([key, all]);
    if (signature === levelsDrawn) return;
    levelsDrawn = signature;
    $('studyLevelsList').replaceChildren(...all.map(row => drawLevel(row)));
  }
  /** Topics with their subtopics, over all papers. Which ones are open is kept while the window is. */
  function drawTopics() {
    const all = overviewOf(learnt), closed = new Set([...$('topicsList').querySelectorAll('details:not([open])')].map(d => d.dataset.topic));
    $('topicsMessage').textContent = all.length ? 'How well you seem to know each idea, from your answers and questions. Move a slider if it is wrong.' : 'Nothing yet. Ideas appear here as you study papers.';
    $('topicsList').replaceChildren(...all.map(({ topic, value, ideas }) => {
      const group = make('details'), summary = make('summary'), head = make('span', 'topic-head'), bar = make('progress');
      group.dataset.topic = topic;
      group.open = !closed.has(topic);
      Object.assign(bar, { max: 100, value: value ?? 0 });
      bar.setAttribute('aria-label', `Confidence in ${topic || 'other ideas'}`);
      head.append(make('span', '', topic || 'Not sorted yet'), bar, make('b', '', value === null ? '?' : `${value}%`));
      summary.append(head);
      group.append(summary, ...ideas.map(idea => {
        const row = drawLevel(idea, idea.papers.join(' · ')), forget = make('button', 'icon-button', '×');
        forget.title = `Take ${idea.name} off the list. It returns if you meet it again`;
        forget.setAttribute('aria-label', `Forget ${idea.name}`);
        forget.onclick = e => { e.preventDefault(); setLevel(idea.name, null); };
        row.append(forget);
        return row;
      }));
      return group;
    }));
  }
  async function openTopics() {
    drawTopics();
    $('topicsDialog').showModal();
    await sortTopics(1);
  }
  /** Puts new ideas under topics once there are `least` of them. */
  async function sortTopics(least) {
    const names = unsorted(learnt).slice(0, 80);
    if (!adapting() || names.length < least) return;
    const answer = await quietly('sort', { kind: 'sort', names, topics: [...new Set(Object.values(learnt.groups))] }), groups = answer && readGroups(answer, names);
    if (!groups || !Object.keys(groups).length) return;
    addTopics({ groups });
    if ($('topicsDialog').open) drawTopics();
  }

  // ---- Work in the background: when it fails, a later step tries again.
  const jobs = {};
  async function quietly(name, request) {
    const of = session;
    if (!of || jobs[name]?.of === of || !assistant.state().signedIn) return null;
    const run = jobs[name] = { of, controller: new AbortController() }, low = [...$('studyEffort').options].find(o => o.value === 'low');
    let answer = '';
    try {
      const chosen = choice();
      assistant.addUsage(await assistant.study({ title: of.record.name, ...chosen, ...(low ? { effort: 'low' } : {}), ...request }, { signal: run.controller.signal, onText: piece => { answer += piece; }, onNotice() {} }), chosen.model);
      return answer;
    } catch { return null; } finally { if (jobs[name] === run) delete jobs[name]; }
  }
  /** Looks ahead for sentences that may stop the reader. */
  async function findSpots() {
    const of = session;
    if (!helping() || !shown || mapping || !of?.whole || !of.record.started) return;
    const { passages, record, at } = of, due = spotsDue({ passages, spots: record.spots, at });
    if (!due.length) return;
    const levels = adapting() ? [...levelsOf(learnt).values()].filter(k => k.value !== null).map(({ name, value }) => ({ name, value })).slice(0, 40) : [];
    const answer = await quietly('spots', { kind: 'spots', gist: record.map?.gist, levels, questions: doc.questions(passage().page), passages: due.map(number => ({ number, text: passages[number].text })) }), found = answer && readSpots(answer, passages, due);
    if (!found) return;
    Object.assign(record.spots, found);
    void keep(of);
    if (session === of) { render(); void findSpots(); }
  }
  let spotsShown = '';
  const spotsHere = () => helping() ? session.record.spots[passage().id] ?? [] : [];
  function renderSpots() {
    const here = passage(), spots = spotsHere(), signature = JSON.stringify([session.key, here.id, spots]);
    $('studySpots').hidden = !spots.length;
    if (signature === spotsShown) return;
    spotsShown = signature;
    void doc.spots(here, spots.map(s => s.quote));
    $('studySpotList').replaceChildren(...spots.map(({ quote, why }) => pointing(make('button', '', why), quote)));
  }
  /** A button that shows on the page which words it is about. */
  function pointing(button, quote) {
    const here = passage();
    button.onpointerenter = button.onfocus = () => { if (quote) doc.quote(here, quote); };
    button.onpointerleave = button.onblur = () => doc.quote(here, null);
    return button;
  }

  // ---- Coming back after a break
  const BREAK = 3 * 3600e3;
  function renderRecap() {
    const { record, passages, at, recap } = session, last = record.turns.at(-1);
    $('studyRecap').hidden = !helping() || !recap || !last || !session.whole; // The last question may have been removed.
    if ($('studyRecap').hidden) return;
    const hours = Math.round((Date.now() - last.time) / 3600e3), ago = hours < 36 ? `${hours} hours` : `${Math.round(hours / 24)} days`;
    if (!recap.where) recap.where = `It has been ${ago}. You are at passage ${at + 1} of ${passages.length}${passage().section ? `, in “${passage().section}”` : ''}.`;
    $('studyRecapWhere').textContent = recap.where;
    $('studyCatchUp').hidden = Boolean(recap.text);
    $('studyCatchUp').textContent = recap.busy ? 'Looking back…' : 'Catch me up';
    if (recap.drawn !== recap.text) { recap.drawn = recap.text; if (recap.text) void renderRich($('studyRecapText'), recap.text); else $('studyRecapText').textContent = ''; }
    $('studyRecall').hidden = !recap.predict;
    $('studyRecall').firstElementChild.textContent = recap.predict ? `Do you still know? ${recap.predict.question}` : '';
    $('studyRecall').lastElementChild.textContent = recap.predict?.answer || '';
  }
  async function catchUp() {
    const of = session, { recap, record, passages, at } = of;
    if (recap.busy) return;
    recap.busy = true;
    say('');
    render();
    const { turns, map } = record, answer = await quietly('recap', { kind: 'recap', ...(adapting() ? readerFor({ passages, map, at, turns, topics: learnt, paper: doc.id(of.key), kind: 'read' }) : {}), ...contextFor({ passages, turns, notes: adapting() ? record.notes : [], map, at }) });
    recap.busy = false;
    if (session !== of) return;
    if (answer) Object.assign(recap, splitAnswer(answer)); else say('Catching up did not work. Try again in a moment.');
    render();
  }
  function drawTurn(turn) {
    const node = make('article', 'study-turn'), answer = make('div', 'answer-view');
    if (!['read', 'stuck'].includes(turn.kind) || turn.thought) node.append(make('p', 'study-said', turn.kind === 'predict' ? `${turn.question}\nYou: ${turn.ask}` : turn.kind === 'sentence' ? `“${turn.ask}”` : turn.thought || turn.ask));
    void renderRich(answer, turn.text);
    node.append(answer);
    if (turn.cut) node.append(make('p', 'study-note', 'This answer was cut short.'));
    node.append(drawAgain(turn));
    return node;
  }
  /** Under each explanation: have it done again, perhaps in a way the reader names. */
  function drawAgain(turn) {
    const box = make('div', 'study-again'), row = make('div', 'ai-row'), start = make('button', 'tool-button', '↻ Explain again');
    const form = make('div', 'study-ask'), wish = make('textarea'), go = make('button', 'button', 'Explain');
    form.hidden = true;
    wish.rows = 1;
    wish.placeholder = 'Optional: simpler, shorter, more maths…';
    wish.setAttribute('aria-label', 'How should it be explained instead? (optional)');
    start.setAttribute('aria-expanded', 'false');
    start.dataset.asks = go.dataset.asks = '';
    start.onclick = () => { form.hidden = !form.hidden; start.setAttribute('aria-expanded', String(!form.hidden)); if (!form.hidden) wish.focus(); };
    go.onclick = () => void step(turn.kind, { redo: turn, wish: wish.value.trim() });
    wish.onkeydown = e => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      if (!go.disabled) go.click();
    };
    row.append(drawSkills(turn), start);
    if (turn.earlier) {
      const back = make('button', 'tool-button', 'Previous version');
      back.dataset.edits = '';
      back.onclick = () => change(turn, turn.earlier);
      row.append(back);
    }
    const gone = make('button', 'tool-button study-remove', 'Remove');
    gone.title = 'Remove this question and its answer';
    gone.dataset.edits = '';
    gone.onclick = () => remove(turn);
    row.append(gone);
    form.append(wish, go);
    box.append(row, form);
    return box;
  }
  /** Takes a question and its answer out of the conversation, so the tutor is no longer told of them. */
  function remove(turn) {
    const { turns } = session.record, index = turns.indexOf(turn);
    if (running || index < 0) return;
    const of = session, removed = of.removed = { turn, index, place: turnsHere().indexOf(turn) };
    setTimeout(() => {
      if (of.removed !== removed) return; // Undone, or another was removed since.
      of.removed = null;
      if (session === of) render();
    }, UNDO_FOR);
    turns.splice(index, 1);
    of.record.notes = forget(of.record.notes, turn.id);
    say('');
    void keep();
    render();
    $('studyTurns').querySelector('.study-removed button')?.focus({ preventScroll: true });
  }
  /** Stands where it was for UNDO_FOR, or until the reader goes to another passage. */
  function drawRemoved() {
    const node = make('div', 'study-note study-removed', 'Question and answer removed. '), undo = make('button', 'tool-button', 'Undo');
    undo.dataset.edits = '';
    undo.onclick = () => {
      if (!session?.removed) return;
      const { turn, index } = session.removed;
      session.record.turns.splice(index, 0, turn);
      session.removed = null;
      void keep();
      render();
    };
    node.append(undo);
    return node;
  }
  /** One button per skill: shows its version of this answer, or asks for it when there is none. */
  function drawSkills(turn) {
    const group = make('div', 'study-versions');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Explained by');
    group.append(...skills().map(({ value, dataset }) => {
      const now = skillOf(turn) === value, made = turn.others?.[value], button = make('button', '', `${now || made ? '' : '+ '}${dataset.name}`);
      button.setAttribute('aria-pressed', String(now));
      button.title = now ? `Explained by ${dataset.name}` : made ? `Show the ${dataset.name} version` : `Ask ${tutor()} for a ${dataset.name} version. This one is kept`;
      button.dataset[now || made ? 'edits' : 'asks'] = '';
      button.onclick = () => { if (made) change(turn, made); else if (!now) void step(turn.kind, { redo: turn, as: value }); };
      return button;
    }));
    return group;
  }
  function change(turn, version) {
    replace(turn, version);
    void keep();
    render();
  }
  function replace(turn, version) {
    showVersion(turn, version);
    if (session) { session.skipped?.delete(turn.id); session.record.notes = forget(session.record.notes, turn.id); }
  }

  // ---- Moving through the paper
  async function goTo(at, focus = true) {
    if (!session || at < 0 || at >= session.passages.length) return;
    session.at = at;
    view = 'read';
    session.removed = null;
    session.record.at = passage().id;
    for (const id of ['studyThought', 'studyAsk', 'studyGuess']) $(id).value = '';
    say('');
    void keep();
    render();
    readingAt = $('studyBody').scrollTop = 0;
    void findSpots();
    if (focus) await doc.show(passage()); else doc.paint();
  }
  function next() {
    const { record, at, passages } = session, { id, appendix } = passage();
    if (turnsHere().length && !record.done.includes(id)) record.done.push(id); // Skipped is not finished.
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
  const skills = () => [...$('studySkill').querySelectorAll('input')];
  const choice = () => ({ model: $('studyModel').value, effort: $('studyEffort').value, skill: skills().find(s => s.checked).value });
  const tutor = (model = $('studyModel').value) => assistant.isClaude(model) ? 'Claude' : 'ChatGPT';
  function used(tokens, model) {
    const { today } = assistant.addUsage(tokens, model);
    $('studyUsage').textContent = `${tokens ? `Last step: ${tokens.total.toLocaleString()} tokens · ` : ''}Margin today with ${tutor(model)}: ${today.toLocaleString()} tokens`;
  }
  /** Reads the whole paper once: what it claims, its symbols, and which ideas each passage needs. */
  async function makeMap() {
    const of = session;
    if (mapping || !of?.whole || of.record.map || !assistant.state().signedIn || !of.passages.some(p => p.text)) return;
    const run = mapping = { controller: new AbortController() };
    const chosen = choice();
    let answer = '', failure = '';
    of.mapFailed = '';
    render();
    try {
      const tokens = await assistant.study({ kind: 'map', title: doc.title(), ...chosen,
        passages: of.passages.map((p, number) => ({ number, section: p.section, text: p.text })),
        ...(adapting() ? { known: [...levelsOf(learnt).values()].map(k => k.name).slice(0, 80) } : {}),
        look: of.passages.flatMap((p, i) => p.appendix ? [] : [i]).slice(0, 150),
      }, { signal: run.controller.signal, onText: piece => { answer += piece; }, onNotice() {} });
      used(tokens, chosen.model);
      of.record.map = readMap(answer, of.passages);
      if (of.record.map) void keep(of); else failure = `${tutor(chosen.model)}’s overview of the paper could not be read. Explanations still work, with less context.`;
    } catch (error) { if (!run.controller.signal.aborted) failure = `The overview of the paper was not made: ${error.message}`; }
    if (mapping === run) mapping = null;
    of.mapFailed = failure;
    if (session === of) { render(); void findSpots(); }
  }
  /** What a finished step shows of the reader is asked by itself, in the background. */
  async function followReader(of, turn) {
    if (!adapting()) return;
    const { map, turns } = of.record, names = namesFor(map, learnt, doc.id(of.key)), version = turn.version || 0;
    const answer = await quietly(`signs ${turn.id}/${version}`, { kind: 'signs', ideas: names, said: `${saidByReader(turn)}${turn.thought ? `\nWhat I think it says: ${turn.thought}` : ''}`, reply: turn.text, next: turn.predict?.question,
      ...(turn.kind === 'predict' ? { question: turn.question, expected: turn.expected } : {}) });
    const found = answer && readSigns(answer, names);
    if (!found || !turns.includes(turn) || (turn.version || 0) !== version) return; // Removed or changed meanwhile.
    const { tests, ...signs } = found;
    Object.assign(turn, signs);
    if (turn.predict && tests) turn.predict.idea = tests;
    void keep(of);
    if (session === of) render();
    void sortTopics(6);
  }
  /** Older steps become short notes in the background. Until then they are sent by name. */
  async function takeNotes(of) {
    const due = adapting() && session === of ? notesDue(of.record) : null, versions = due?.turns.map(t => t.version || 0);
    const answer = due && await quietly('notes', { kind: 'notes', ...notesRequest(due, of.passages, t => of.turnPlace(t)) }), notes = answer && addNotes(of.record, due, versions, answer);
    if (!notes) return;
    of.record.notes = notes;
    void keep(of);
    void takeNotes(of);
  }
  async function step(kind, { redo = null, as = '', wish = '', ask = redo?.ask ?? '', quote = redo?.quote ?? '', ...more } = {}) {
    if (running || !session?.whole) return;
    if (redo?.kind === 'predict') more = { question: redo.question, expected: redo.expected, ...(redo.idea ? { idea: redo.idea } : {}), ...(redo.again ? { again: true } : {}) };
    const of = session, at = of.at, here = passage(), thought = redo ? redo.thought || '' : ['read', 'stuck'].includes(kind) ? $('studyThought').value.trim() : '';
    const run = running = { session: of, at, controller: new AbortController() }, { signal } = run.controller, draft = $('studyDraft'), { model, effort } = choice();
    // An answer done again keeps its skill, whatever the settings say now, unless another is asked for.
    const skill = redo ? as || skillOf(redo) : choice().skill;
    let answer = '', cut = false, tokens = null, timer = 0, done = redo;
    say('');
    draft.textContent = 'Thinking…';
    doc.quote(here, null);
    render();
    $('studyDraftBox').scrollIntoView({ block: 'nearest' });
    const paint = () => { timer ||= setTimeout(() => { timer = 0; if (running === run) void renderRich(draft, splitAnswer(answer).text || 'Thinking…', { done: false }); }, 120); };
    try {
      const images = [];
      // Signs in equations and figures are lost in the text, so the tutor sees those pages.
      if (here.visual || ['sentence', 'ask'].includes(kind) && !here.text) {
        for (const page of [...new Set([here.page, ...here.parts.map(p => p.page)])].slice(0, 2)) {
          if (signal.aborted) break;
          const canvas = await stoppable(drawPage(doc.pdf(), page + 1, 1500), signal);
          images.push({ number: page + 1, image: canvas.toDataURL('image/jpeg', .8) });
          canvas.width = canvas.height = 0;
        }
      }
      signal.throwIfAborted();
      // Done again, a step is told only what came before it.
      // Another skill's version is for comparing: a fresh start, not a repair.
      const compare = Boolean(as);
      const { turns } = of.record, before = redo ? turns.slice(0, turns.indexOf(redo)) : turns;
      const { map } = of.record, notes = adapting() ? of.record.notes : [], paper = doc.id(of.key), reader = !adapting() ? {}
        : readerFor({ passages: of.passages, map, at, turns: before, topics: { ...learnt, papers: { ...learnt.papers, [paper]: { title: of.record.name, events: eventsOf(before) } } }, paper, kind });
      tokens = await assistant.study({ kind, ask, quote, thought, ...more, ...(redo && !compare ? { rejected: redo.text, wish } : {}), title: of.record.name, model, effort, skill, images, questions: doc.questions(here.page), ...reader,
        ...contextFor({ passages: of.passages, turns: before, notes, map, at }) },
      { signal, onText: piece => { answer += piece; paint(); }, onNotice: say });
      used(tokens, model);
    } catch (error) {
      cut = true;
      if (!signal.aborted) { say(error.message); void assistant.refresh(); }
    }
    clearTimeout(timer);
    if (running === run) {
      draft.richTurn = (draft.richTurn || 0) + 1; // Drops a late repaint.
      draft.textContent = '';
      running = null;
    }
    // With the Original skill, and after a second try, an answered question is not followed by another.
    const parts = splitAnswer(answer), { text, topics } = parts, predict = kind === 'predict' && (more.again || skill === 'original') ? null : parts.predict;
    if (redo) {
      // Half an answer never takes the place of a whole one.
      if (text && !cut) { replace(redo, { text, topics, predict, ...(wish ? { wish } : {}), model, effort, skill }); void keep(of); }
      else if (!cut) say(`${tutor(model)} sent an empty answer. The explanation is unchanged.`);
      else if (signal.aborted && session === of) say('Stopped. The explanation is unchanged.');
    } else if (text) {
      of.record.turns.push(done = { id: `${Date.now().toString(36)}${of.record.turns.length}`, passage: here.id, kind, ask, ...(quote ? { quote } : {}), ...(thought ? { thought } : {}), ...more, text, topics, predict, time: Date.now(), model, effort, skill, ...(cut ? { cut } : {}) });
      void keep(of);
      if (session === of) for (const [id, kinds] of [['studyThought', ['read', 'stuck']], ['studyAsk', ['ask']], ['studyGuess', ['predict']]]) if (kinds.includes(kind)) $(id).value = '';
    } else if (!cut) say(`${tutor(model)} sent an empty answer. Try again.`);
    if (session !== of) return;
    render();
    if (text && !cut) { void followReader(of, done); void takeNotes(of); }
    if (text && shown && of.at === at) $('studyTurns').querySelectorAll('.study-turn')[redo ? turnsHere().indexOf(redo) : turnsHere().length - 1]?.scrollIntoView({ block: 'start' });
  }

  // ---- Controls
  $('studyButton').onclick = () => { if (shown) close(); else void open(); };
  $('studyClose').onclick = () => { close(); doc.focus(); };
  $('studyContinue').onclick = () => assistant.openAccounts();
  $('studyStart').onclick = () => {
    session.record.started = true;
    void makeMap();
    void goTo(session.at);
  };
  $('studyPrevious').onclick = $('studyBack').onclick = () => void goTo(session.at - 1);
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
    const ask = $('studyGuess').value.trim(), { predict, kind } = turnsHere().at(-1) ?? {};
    if (!ask) $('studyGuess').focus(); // A first miss gets a hint and a narrower question; the second try is the last.
    else if (predict) void step('predict', { ask, question: predict.question, expected: predict.answer, ...(predict.idea ? { idea: predict.idea } : {}), ...(kind === 'predict' ? { again: true } : {}) });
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
  const SKILL = 'margin:study-skill';
  try { const last = skills().find(s => s.value === localStorage.getItem(SKILL)); if (last) last.checked = true; } catch { /* Not remembered. */ }
  $('studySkill').onchange = () => { try { localStorage.setItem(SKILL, choice().skill); } catch { /* For this visit only. */ } };
  // Each of the two can be switched off, which leaves the plain explanations.
  for (const [id, store, then] of [['studyAdapt', 'margin:study-adapt', () => { if (session) shareEvents(session); }], ['studyHelp', 'margin:study-help', () => void findSpots()]]) {
    try { $(id).checked = localStorage.getItem(store) !== 'off'; } catch { /* Not remembered. */ }
    $(id).onchange = () => {
      try { localStorage.setItem(store, $(id).checked ? 'on' : 'off'); } catch { /* For this visit only. */ }
      then();
      render();
    };
  }
  for (const tab of $('studyTabs').children) tab.onclick = () => show(tab.dataset.view);
  $('studyTabs').onkeydown = e => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key], tabs = [...$('studyTabs').children].filter(t => !t.hidden);
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const next = tabs[(tabs.findIndex(t => t.dataset.view === view) + step + tabs.length) % tabs.length];
    show(next.dataset.view);
    next.focus();
  };
  $('studyTopicsButton').onclick = () => void openTopics();
  $('closeTopics').onclick = () => $('topicsDialog').close();
  $('studyCatchUp').onclick = () => void catchUp();
  $('studyRecapClose').onclick = () => { session.recap = null; render(); };
  assistant.choices({ model: $('studyModel'), effort: $('studyEffort'), store: 'margin:study' });
  assistant.onChange(() => {
    $('studyButton').hidden = !assistant.state().available;
    if (!shown) return;
    render();
    // Another company gets the paper only once the reader goes on with it.
    if (assistant.state().replaced) return say(`${tutor() === 'Claude' ? 'ChatGPT' : 'Claude'} is not available now. If you go on, ${tutor()} explains.`);
    if (session?.record.started && !session.mapFailed) void makeMap();
  });
  return { open, close, release, moved, settled: () => saving, get passage() { return shown && session?.record.started ? passage() : null; } };
}
