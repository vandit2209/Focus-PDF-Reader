/** The Settings window: a list of sections at its side, and one of them open. The parts of
 * Margin a section belongs to fill it, and say when it is of use here (`offer`). */
export function createSettings() {
  const $ = id => document.getElementById(id), dialog = $('settingsDialog'), tabs = [...$('settingsTabs').children], shown = {};
  let current = null;
  const usable = () => tabs.filter(tab => !tab.hidden);
  function select(name) {
    const chosen = usable().find(tab => tab.dataset.section === name) ?? usable()[0];
    current = chosen.dataset.section;
    for (const tab of tabs) {
      tab.setAttribute('aria-selected', String(tab === chosen));
      tab.tabIndex = tab === chosen ? 0 : -1;
      $(tab.getAttribute('aria-controls')).hidden = tab !== chosen;
    }
    chosen.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    $('settingsBody').scrollTop = 0;
    for (const act of shown[current] ?? []) act();
    return chosen;
  }
  /** Opens at a section, or where the reader last was. */
  function open(name = current) {
    for (const other of document.querySelectorAll('dialog[open]')) if (other !== dialog) other.close();
    if (!dialog.open) dialog.showModal();
    select(name).focus();
  }
  for (const tab of tabs) tab.onclick = () => select(tab.dataset.section);
  $('settingsTabs').onkeydown = e => {
    const list = usable(), at = list.indexOf(document.activeElement), next = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: list.length - 1 }[e.key];
    if (next === undefined || at < 0) return;
    e.preventDefault();
    e.stopPropagation();
    select(list[(next + list.length) % list.length].dataset.section).focus();
  };
  $('aboutVersion').textContent = document.querySelector('.app-version').textContent.slice(1);
  $('settingsButton').onclick = () => open();
  $('closeSettings').onclick = () => dialog.close();
  return {
    open,
    offer(name, on) { tabs.find(tab => tab.dataset.section === name).hidden = !on; if (dialog.open && current === name && !on) select(); },
    /** Runs `act` each time the section comes into view. */
    onShow(name, act) { (shown[name] ??= []).push(act); },
  };
}
