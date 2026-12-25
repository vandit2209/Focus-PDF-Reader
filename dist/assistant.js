import { renderRich } from './rich-text.js';

/** "Ask ChatGPT" in the question panel. Sign-in and tokens live in the local server
 * (scripts/chatgpt.mjs); without it, as on the website, this stays hidden. */
export function createAssistant({ ready, context, toast }) {
  const $ = id => document.getElementById(id);
  let service = null, status = null, panel = null, running = null, poll = 0, modelsFor = null, lastTokens = null;
  const remember = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
  const recall = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const say = text => { $('aiMessage').textContent = text; };

  // ---- What Margin itself has used today; the plan's own limits are only on OpenAI's page.
  const today = () => new Date().toLocaleDateString('en-CA');
  function used() {
    try { const saved = JSON.parse(recall('margin:chatgpt-usage')); if (saved?.day === today()) return saved; } catch {}
    return { day: today(), questions: 0, tokens: 0 };
  }
  const count = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
  function showUsage(last) {
    const { questions, tokens } = used();
    $('aiUsage').hidden = !questions;
    $('aiUsage').textContent = `${last ? `This answer: ${count(last.total, 'token')} (${last.sent.toLocaleString()} sent) · ` : ''}Margin today: ${count(questions, 'question')}, ${count(tokens, 'token')}`;
  }
  function addUsage(tokens) {
    const now = used();
    remember('margin:chatgpt-usage', JSON.stringify({ day: now.day, questions: now.questions + 1, tokens: now.tokens + (tokens?.total || 0) }));
    showUsage(tokens);
  }
  function button(label, account) {
    const node = document.createElement('button');
    node.className = 'button';
    node.textContent = label;
    node.onclick = () => signIn(account);
    return node;
  }
  function render() {
    const usable = status.signedIn && status.planEnabled;
    $('aiPanel').hidden = false;
    if (!running) showUsage(lastTokens);
    $('aiPending').hidden = !status.pending;
    $('aiSignedIn').hidden = status.pending || !usable;
    $('aiSignedOut').hidden = status.pending || usable;
    const saved = status.accounts;
    $('aiAccounts').replaceChildren(...saved.length
      ? [...saved.map(a => button(`Continue with ChatGPT as ${a.label}`, a.id)), button('Use another account')]
      : [button('Continue with ChatGPT')]);
    $('aiEmail').textContent = saved.find(a => a.id === status.active)?.label || 'Account';
  }
  async function refresh() {
    const before = status;
    status = await service.status();
    render();
    if (status.error) say(status.error);
    else if (status.signedIn && !status.planEnabled) say('Margin was not allowed to use your ChatGPT plan. Continue again to allow it.');
    clearTimeout(poll);
    if (status.pending) poll = setTimeout(() => refresh().catch(error => say(error.message)), 1200);
    if (!status.signedIn || !status.planEnabled) { modelsFor = null; return; }
    if (before?.pending && !status.pending && !status.error) {
      say('');
      if (!recall('margin:chatgpt-welcome')) { remember('margin:chatgpt-welcome', '1'); if (!document.querySelector('dialog[open]')) $('aiWelcome').showModal(); }
    }
    if (modelsFor !== status.active) await loadModels();
  }
  async function loadModels() {
    const account = status.active;
    const models = await service.models();
    if (account !== status.active) return;
    modelsFor = account;
    $('aiModel').replaceChildren(...models.map(m => new Option(m.name, m.id)));
    const last = recall('margin:chatgpt-model');
    if (models.some(m => m.id === last)) $('aiModel').value = last;
    $('aiAsk').disabled = !models.length;
    if (!models.length) say('No ChatGPT models are available to this account.');
  }
  async function signIn(account) {
    say('');
    // Opened during the click, before waiting, or the browser would block it.
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    try {
      const { url } = await service.login(account);
      if (tab) tab.location.replace(url);
      else { await service.cancel(); say('The browser blocked the sign-in tab. Allow pop-ups for Margin and try again.'); }
      await refresh();
    } catch (error) { tab?.close(); say(error.message); }
  }
  async function askNow() {
    if (running) return stop();
    const mark = panel.mark();
    if (!mark) return;
    if (!mark.note?.trim()) { say('Write a question first.'); $('askQuestion').focus(); return; }
    const run = running = { controller: new AbortController(), text: '', discard: false };
    const draft = $('aiDraft');
    say('');
    draft.hidden = false;
    draft.textContent = 'Thinking…';
    $('aiAsk').textContent = 'Stop';
    let failure = null;
    try {
      const request = { ...await context(mark, !$('aiPageOnly').checked), question: mark.note, model: $('aiModel').value };
      if (!run.controller.signal.aborted) lastTokens = await service.ask(request, { signal: run.controller.signal, onText(text) {
        if (run.discard) return;
        run.text += text;
        run.paint ||= setTimeout(async () => {
          const following = draft.scrollHeight - draft.scrollTop - draft.clientHeight < 30;
          await renderRich(draft, run.text, { done: false });
          run.paint = 0;
          if (following) draft.scrollTop = draft.scrollHeight;
        }, 120);
      } });
      if (!run.controller.signal.aborted) addUsage(lastTokens);
    } catch (error) { failure = run.controller.signal.aborted ? null : error; }
    clearTimeout(run.paint);
    if (running === run) {
      running = null;
      draft.hidden = true;
      draft.richTurn = (draft.richTurn || 0) + 1; // Drops a late repaint.
      draft.textContent = '';
      $('aiAsk').textContent = 'Ask ChatGPT';
    }
    if (run.discard) return;
    // A stopped or interrupted answer keeps what had arrived.
    if (run.text.trim()) panel.answer(mark.id, run.text.trim());
    if (failure) {
      await refresh().catch(() => {}); // The sign-in may have ended.
      say(failure.message);
    }
  }
  /** Ends the current answer; `discard` when its question is no longer shown. */
  function stop(discard = false) {
    if (!running) return;
    running.discard = discard;
    running.controller.abort();
    if (!discard) return;
    running = null;
    $('aiDraft').hidden = true;
    $('aiAsk').textContent = 'Ask ChatGPT';
  }
  $('aiAsk').onclick = () => void askNow();
  $('aiModel').onchange = e => remember('margin:chatgpt-model', e.target.value);
  $('aiPageOnly').checked = recall('margin:chatgpt-page-only') === '1';
  $('aiPageOnly').onchange = e => remember('margin:chatgpt-page-only', e.target.checked ? '1' : '0');
  $('aiManage').onclick = e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return; // The reader asked for a tab or window of their own.
    e.preventDefault();
    const width = 520, height = Math.min(760, screen.availHeight);
    window.open(e.currentTarget.href, '_blank', `popup,noopener,noreferrer,width=${width},height=${height},left=${Math.max(0, screenX + outerWidth - width)},top=${screenY + 60}`);
  };
  $('aiCancel').onclick = () => service.cancel().then(refresh).catch(error => say(error.message));
  $('aiSwitch').onclick = () => signIn();
  $('aiSignOut').onclick = async () => {
    try {
      stop();
      const { revoked } = await service.logout();
      say('');
      await refresh();
      if (!revoked) toast('Signed out here, but OpenAI did not confirm it. You can disconnect Margin in ChatGPT settings.');
    } catch (error) { say(error.message); }
  };
  void ready.then(async found => {
    if (!(service = found)) return;
    await refresh();
  }).catch(error => say(error.message));
  return { stop, attach(target) { panel = target; } };
}
