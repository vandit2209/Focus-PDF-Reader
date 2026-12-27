/** The page's side of the Margin app (desktop/main.mjs): opening PDFs from the system,
 * keeping marks safe before a window closes, new versions, and removing the app.
 * In a browser there is no app, and this does nothing. */
export const app = window.marginApp ?? null;

export function createDesktop({ open, leave, command, toast, folder }) {
  const $ = id => document.getElementById(id);
  if (!app) return { report() {} };
  document.documentElement.classList.add('in-app');
  for (const id of ['appButton', 'appFromHelp']) $(id).hidden = false;
  let state = null, dismissed = null, asked = false;

  const name = () => `Margin ${state.latest}`;
  function describe() {
    const { phase, progress, current, own, message, size } = state, much = size ? ` (${size < 1e6 ? 'under 1' : Math.round(size / 1e6)} MB)` : '';
    return {
      idle: [`You have version ${current}.`, 'Check for updates', 'check'],
      checking: ['Looking for a new version…', 'Checking…', null],
      none: [`You have version ${current}, the newest.`, 'Check again', 'check'],
      available: [`${name()} is available. You have ${current}.`, own ? 'Update' : `Download ${name()}`, 'download'],
      downloading: [progress < 100 ? `Downloading ${name()}${much}… ${progress}%` : `Checking ${name()}…`, 'Downloading…', null],
      ready: [`${name()} is ready.`, own ? 'Restart to update' : 'Install', 'install'],
      error: [message, 'Try again', state.latest ? 'download' : 'check'],
    }[phase];
  }
  function render() {
    const [text, label, action] = describe();
    $('appVersion').textContent = `Version ${state.current}`;
    $('updateStatus').textContent = text;
    $('updateButton').textContent = label;
    $('updateButton').disabled = !action;
    $('updateButton').onclick = () => { asked = true; act(action); };
    $('updateAuto').checked = state.auto;
    // A quiet notice for news; checking and failures show only in the dialog.
    const news = ['available', 'downloading', 'ready'].includes(state.phase) && dismissed !== `${state.latest} ${state.phase}`
      && !(state.phase === 'downloading' && !asked);
    $('updateNotice').hidden = !news;
    $('updateNoticeText').textContent = text;
    $('updateNoticeButton').hidden = !action;
    $('updateNoticeButton').textContent = label;
    $('updateNoticeButton').onclick = () => { asked = true; act(action); };
  }
  const act = action => app.update(action).catch(() => toast('Margin could not do that. Try again.'));
  function show() {
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    $('appFolder').textContent = folder() || 'its own folder';
    $('appDialog').showModal();
  }
  $('appButton').onclick = $('appFromHelp').onclick = show;
  $('closeApp').onclick = () => $('appDialog').close();
  $('updateNotes').onclick = () => act('notes');
  $('updateAuto').onchange = event => act(event.target.checked ? 'auto:on' : 'auto:off');
  $('updateLater').onclick = () => { dismissed = `${state.latest} ${state.phase}`; render(); };
  $('uninstallButton').onclick = () => app.uninstall().catch(() => toast('Margin could not be uninstalled. Nothing was removed.'));

  app.onUpdate(next => { state = next; render(); });
  app.onOpen(id => open(id));
  app.onCommand(name => { if (name === 'about') show(); else command(name); });
  app.onLeave(async () => {
    try { await leave(() => app.left('kept')); }
    finally { void app.left('done'); }
  });
  /** Call once the page can open PDFs; the app then sends the one it was started with. */
  void app.hello().then(hello => { state = hello.updates; render(); });
  return { report: id => { void app.report(id).catch(() => {}); } };
}
