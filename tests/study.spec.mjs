import { test, expect } from '@playwright/test';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createLibrary } from '../scripts/library.mjs';
import { createServer } from '../scripts/server.mjs';
import { createChatGPT } from '../scripts/chatgpt.mjs';
import { createClaudeCode } from '../scripts/claude-code.mjs';
import { fakeOpenAI } from './fake-openai.mjs';

const PAPER = process.env.STUDY_PAPER || 'tests/math-paper.pdf', SHOTS = process.env.STUDY_SHOTS;
const answer = (text, block) => [{ type: 'response.output_text.delta', delta: text }, ...(block ? [{ type: 'response.output_text.delta', delta: `\n\n\`\`\`study\n${JSON.stringify(block)}\n\`\`\`` }] : []),
  { type: 'response.completed', response: { usage: { input_tokens: 900, output_tokens: 100, total_tokens: 1000 } } }];

const tab = (page, name) => page.locator('#studyTabs').getByRole('tab', { name }).click();
/** A paper, a stand-in for ChatGPT, and what it was asked. */
async function studying({ page, context, claude = null }, run) {
  const dataDir = await mkdtemp(join(tmpdir(), 'margin-study-')), root = resolve('dist'), fake = fakeOpenAI(), errors = [];
  const reply = { block: null, hold: null };
  let library;
  const asked = [], noted = [], looked = [];
  fake.reply = body => {
    const input = body.input[0].content, text = typeof input === 'string' ? input : input.at(-1).text;
    if (body.instructions.startsWith('You prepare')) return answer(JSON.stringify({ gist: 'The gist.', concepts: [{ name: 'Backup idea', means: 'It backs up.', at: 0, used: [0, 1] }], symbols: [], look: { 0: 'What problem is named here?' } }));
    if (body.instructions.startsWith('You keep private')) return answer(JSON.stringify(reply.signs ?? {}));
    if (body.instructions.startsWith('You keep an overview')) return answer(JSON.stringify({ topics: [{ name: 'Reinforcement learning', ideas: ['Backup idea'] }] }));
    if (body.instructions.startsWith('You help')) { looked.push(text); return answer(JSON.stringify(reply.spots ?? {})); }
    if (body.instructions.startsWith('You are the tutor of')) return answer('You were at the *backup*.', { predict: { question: 'What is a backup?', answer: 'An update.' } });
    if (body.instructions.startsWith('You keep')) { noted.push(text); return answer('They mixed up the max.'); }
    asked.push({ text, body });
    return reply.hold ?? answer(`Explanation ${asked.length} with $x^2$.`, reply.block);
  };
  const server = createServer({ root, library: { handle: (...args) => library.handle(...args) } });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  library = createLibrary({ dataDir, port, root, find: async () => [], picker: null, chatgpt: createChatGPT({ dataDir, fetch: fake.fetch }), ...(claude ? { claudeCode: createClaudeCode({ dataDir, find: async () => claude.program }) } : {}) });
  page.on('pageerror', e => errors.push(e.message));
  const openPaper = async () => {
    await page.goto(`http://127.0.0.1:${port}`);
    await page.locator('#fileInput').setInputFiles(PAPER);
    await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
  };
  const shot = name => SHOTS && page.screenshot({ path: join(SHOTS, `${name}.png`) });
  try {
    await run({ dataDir, fake, errors, asked, noted, looked, reply, openPaper, shot });
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await rm(dataDir, { recursive: true, force: true });
  }
}
test('study a paper: try, explain, go deeper, predict, move on, and come back later', ({ page, context }) => studying({ page, context }, async ({ dataDir, fake, errors, asked, reply, openPaper, shot }) => {
  await context.route('https://auth.openai.com/**', route => route.fulfill({ status: 302, headers: { location: fake.approve(route.request().url()) } }));
  await openPaper();
  await page.locator('#studyButton').click();
  await expect(page.locator('#studyStart')).toBeDisabled(); // Not signed in.
  await page.locator('#studyContinue').click();
  await approve({ page, context });
  await page.getByRole('button', { name: 'Got it' }).click();
  await page.locator('#closeSettings').click();
  await expect(page.locator('#studyModel option')).toHaveText(['Big model', 'Small model']);
  await page.locator('#studyEffort').selectOption('low');
  await shot('1-intro');
  expect(fake.requests.some(r => r.pathname === '/v1/responses')).toBe(false); // Nothing is sent before Start.
  await page.locator('#studyStart').click();
  await expect(page.locator('#studyLook')).toHaveText('What problem is named here?');
  await expect(page.locator('#studyChoose')).toBeHidden();
  await expect(page.locator('.mark.passage').first()).toBeAttached();
  await shot('2-read');

  // The reader tries first; the explanation answers that.
  const quote = await page.evaluate(() => document.querySelector('#studyExcerpt').textContent.split(' · ')[1].split(' ').slice(0, 4).join(' '));
  reply.block = { topics: [{ label: 'Why the backup matters', quote }, { label: 'What a policy is', quote: '' }], predict: { question: 'What if it were zero?', answer: 'Nothing changes.' } };
  await page.locator('#studyThought').fill('It says values are too high');
  await page.locator('#studyIRead').click();
  await expect(page.locator('#studyTurns .answer-view')).toHaveCount(1);
  await expect(page.locator('#studyTurns .katex')).toHaveCount(1);
  await expect(page.locator('#studyTurns')).not.toContainText('topics');
  expect(asked[0].text).toContain('It says values are too high');
  expect(asked[0].text).toContain('Backup idea: It backs up.');
  expect(asked[0].body.reasoning).toEqual({ effort: 'low' });
  await expect(page.locator('#studyTopics .study-topic')).toHaveText(['Why the backup matters', 'What a policy is']);
  await page.locator('#studyTopics .study-topic').first().hover();
  await expect(page.locator('.mark.passage-quote').first()).toBeAttached();
  await shot('3-choose');

  // A prediction, then a topic, a question and the focused sentence.
  // A miss brings a narrower question; the second try ends it, whatever ChatGPT sends.
  reply.block = { topics: [], predict: { question: 'And if it were one?', answer: 'It doubles.' } };
  await page.locator('#studyGuess').fill('It would explode');
  await page.locator('#studyCheck').click();
  await expect(page.locator('#studyTurns .answer-view')).toHaveCount(2);
  expect(asked[1].text).toContain('which I have not seen: Nothing changes.');
  expect(asked[1].text).toContain('do not give the answer yet');
  await expect(page.locator('#studyPredictText')).toHaveText('And if it were one?');
  await expect(page.locator('#studyTurns')).not.toContainText('It doubles.');
  await page.locator('#studyGuess').fill('It would stay the same');
  await page.locator('#studyCheck').click();
  await expect(page.locator('#studyTurns .answer-view')).toHaveCount(3);
  expect(asked[2].text).toContain('Give the answer plainly');
  reply.block = null;
  await expect(page.locator('#studyPredict')).toBeHidden();
  await page.locator('#studyTopics .study-topic').first().click();
  await expect(page.locator('#studyTurns .answer-view')).toHaveCount(4);
  expect(asked[3].text).toContain('Explain this further: Why the backup matters');
  await expect(page.locator('#studyTopics .study-topic')).toHaveText(['What a policy is']);
  await page.locator('#studyAsk').fill('Why at all?');
  await page.locator('#studyAsk').press('Enter');
  await expect(page.locator('#studyTurns .answer-view')).toHaveCount(5);
  await expect(page.locator('#studyAsk')).toHaveValue('');
  await page.locator('#studySentence').click();
  await expect(page.locator('#studyTurns .answer-view')).toHaveCount(6);
  expect(asked[5].text).toMatch(/Explain this sentence of the paper in its context: "\S+/);

  // Stopping keeps what had arrived.
  reply.hold = [{ type: 'response.output_text.delta', delta: 'Half an answer' }, { wait: 20000 }];
  await page.locator('#studyAsk').fill('Long one');
  await page.locator('#studySend').click();
  await expect(page.locator('#studyDraft')).toContainText('Half an answer');
  await page.locator('#studyStop').click();
  await expect(page.locator('#studyTurns')).toContainText('This answer was cut short.');
  reply.hold = null;

  // Explained again as wished, in place; only the new version is sent later.
  const turn = page.locator('.study-turn').first(), old = await turn.locator('.answer-view').innerText();
  await turn.getByRole('button', { name: 'Explain again' }).click();
  await turn.getByRole('textbox').fill('Use a cooking example');
  await shot('5-again');
  reply.hold = [{ type: 'response.output_text.delta', delta: 'Half a redo' }, { wait: 20000 }];
  await turn.getByRole('textbox').press('Enter');
  await expect(page.locator('#studyDraft')).toContainText('Half a redo');
  await page.locator('#studyStop').click();
  await expect(page.locator('#studyMessage')).toContainText('unchanged');
  expect(await turn.locator('.answer-view').innerText()).toBe(old);
  reply.hold = answer('A better version.');
  await turn.getByRole('button', { name: 'Explain', exact: true }).click();
  await expect(turn.locator('.answer-view')).toHaveText('A better version.');
  reply.hold = null;
  await expect(page.locator('.study-turn')).toHaveCount(7);
  expect(asked.at(-1).text).toContain('What I want instead: Use a cooking example');
  expect(asked.at(-1).text).toContain('Explanation 1 with');
  expect(asked.at(-1).text).toContain('It says values are too high');
  expect(asked.at(-1).text).not.toContain('Why at all?'); // Nothing from later steps.
  await turn.getByRole('button', { name: 'Previous version' }).click();
  await expect(turn.locator('.katex')).toHaveCount(1);
  await turn.getByRole('button', { name: 'Previous version' }).click();
  await expect(turn.locator('.answer-view')).toHaveText('A better version.');

  // The other skill explains any answer afresh, from under the answer itself; each keeps its own versions.
  const learn = asked.at(-1).body.instructions, shown = name => expect(turn.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
  await shown('Claude Learn');
  await turn.getByRole('button', { name: '+ Original' }).click();
  await shown('Original');
  await shot('12-versions');
  expect(asked.at(-1).body.instructions).not.toBe(learn);
  expect(asked.at(-1).text).not.toContain('did not work for me');
  expect(asked.at(-1).text).not.toContain('A better version.');
  await expect(turn.getByRole('button', { name: 'Previous version' })).toHaveCount(0);
  const before = asked.length;
  await turn.getByRole('button', { name: 'Claude Learn', exact: true }).click();
  await shown('Claude Learn');
  await expect(turn.locator('.answer-view')).toHaveText('A better version.');
  await expect(turn.getByRole('button', { name: 'Previous version' })).toBeVisible();
  expect(asked.length).toBe(before); // Kept, so not asked again.
  await tab(page, 'Settings');
  await page.locator('#studySkill').getByText('Original').click();
  await shot('7-skill');
  await tab(page, 'Read');

  // A question goes with its answer, comes back in its place, and is not sent once removed.
  const saidWhy = page.locator('.study-turn', { hasText: 'Why at all?' });
  await saidWhy.getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.study-turn')).toHaveCount(6);
  await page.locator('.study-removed').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.study-turn').nth(4)).toContainText('Why at all?');
  await expect(page.locator('.study-removed')).toHaveCount(0);
  await page.clock.install();
  await saidWhy.getByRole('button', { name: 'Remove' }).click();
  await shot('6-removed');
  await page.clock.fastForward(8000);
  await expect(page.locator('.study-removed')).toHaveCount(1);
  await page.clock.fastForward(2000);
  await expect(page.locator('.study-removed')).toHaveCount(0);
  await expect(page.locator('.study-turn')).toHaveCount(6);
  await page.locator('#studyAsk').fill('What now?');
  await page.locator('#studySend').click();
  await expect(page.locator('.study-turn')).toHaveCount(7);
  expect(asked.at(-1).text).toContain('What now?');
  expect(asked.at(-1).text).not.toContain('Why at all?');

  // On to the next passage, and back after reopening.
  await page.locator('#studyNext').click();
  await expect(page.locator('#studyWhere')).toContainText('Passage 2 of');
  await expect(page.locator('.study-removed')).toHaveCount(0);
  await expect(page.locator('#studyRead')).toBeVisible();
  await expect(page.locator('#studyDone')).toHaveJSProperty('value', 1);
  await page.locator('#studyStuck').click();
  await expect(page.locator('#studyTurns .answer-view')).toHaveCount(1);
  expect(asked.at(-1).text).toContain('I am stuck on this passage');
  expect(asked.at(-1).text).toContain('Already covered earlier');
  // A question panel takes its place, and gives it back.
  await page.locator('#viewport').focus();
  await page.keyboard.press('q');
  await page.keyboard.press('q');
  await expect(page.locator('#askPanel')).toBeVisible();
  await expect(page.locator('#studyPanel')).toBeHidden();
  await page.locator('#studyButton').click();
  await expect(page.locator('#askPanel')).toBeHidden();
  await expect(page.locator('#studyWhere')).toContainText('Passage 2 of');
  const [file] = await readdir(join(dataDir, 'study')), saved = JSON.parse(await readFile(join(dataDir, 'study', file), 'utf8'));
  expect(saved.turns.length).toBe(8);
  const maps = () => fake.requests.filter(r => r.body?.instructions?.startsWith('You prepare')).length;
  expect(maps()).toBe(1);
  await openPaper();
  await page.locator('#studyButton').click();
  await expect(page.locator('#studyWhere')).toContainText('Passage 2 of');
  await expect(page.locator('#studyTurns .answer-view')).toHaveCount(1);
  await expect(page.locator('#studyEffort')).toHaveValue('low');
  await expect(page.locator('#studySkill input[value=original]')).toBeChecked();
  await page.locator('#studyPrevious').click();
  await expect(page.locator('#studyTurns .answer-view')).toHaveCount(7);
  await expect(page.locator('.study-turn .answer-view').first()).toHaveText('A better version.');
  expect(maps()).toBe(1); // The paper is read once.

  await expect(page.locator('.study-turn', { hasText: 'Why at all?' })).toHaveCount(0);

  // A failure says so and leaves the choices.
  fake.askError = [{ error: { code: 'subscription_sharing_usage_limit_exceeded' } }, 429];
  await page.locator('#studyAsk').fill('Again?');
  await page.locator('#studySend').click();
  await expect(page.locator('#studyMessage')).toContainText('usage limit');
  await expect(page.locator('#studyAsk')).toHaveValue('Again?');
  await expect(page.locator('#studySend')).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 800 });
  await shot('4-phone');
  expect(errors).toEqual([]);
}));
/** Signs in and closes the tab that was for it, as a person would. Behind an open tab, Chrome may
 *  draw Margin only once a second, and every click takes two. */
async function approve({ page, context }) {
  const opened = context.waitForEvent('page');
  await page.locator('#aiAccounts button').first().click();
  const tab = await opened;
  await expect(tab.locator('body')).toContainText('You are signed in');
  await tab.close();
}
const signIn = async ({ page, context, fake, openPaper }) => {
  await context.route('https://auth.openai.com/**', route => route.fulfill({ status: 302, headers: { location: fake.approve(route.request().url()) } }));
  await openPaper();
  await page.locator('#studyButton').click();
  await page.locator('#studyContinue').click();
  await approve({ page, context });
  await page.getByRole('button', { name: 'Got it' }).click();
  await page.locator('#closeSettings').click();
  await page.locator('#studyStart').click();
};
const asker = page => async question => {
  const turns = page.locator('.study-turn'), count = await turns.count();
  await page.locator('#studyAsk').fill(question);
  await page.locator('#studySend').click();
  await expect(turns).toHaveCount(count + 1);
};
test('levels follow the answers, can be corrected, and shape what ChatGPT is told', ({ page, context }) => studying({ page, context }, async ({ dataDir, fake, errors, asked, noted, reply, openPaper, shot }) => {
  await signIn({ page, context, fake, openPaper });
  const row = page.locator('#studyLevelsList .study-level', { hasText: 'Backup idea' }), level = row.locator('output'), turns = page.locator('.study-turn'), ask = asker(page);
  await expect(level).toHaveText('?');
  const predict = { question: 'What if it were zero?', answer: 'Nothing.' };
  reply.block = { topics: [], predict };
  reply.signs = { ideas: ['Backup idea'], signs: [], verdict: null, tests: 'backup idea' };
  await page.locator('#studyIRead').click();
  await expect(turns).toHaveCount(1);
  await expect(level).toHaveText('?');
  const guess = async now => {
    const count = await turns.count();
    reply.signs = { ...reply.signs, verdict: 'right' };
    await page.locator('#studyGuess').fill('Nothing');
    await page.locator('#studyCheck').click();
    await expect(turns).toHaveCount(count + 1);
    await expect(level).toHaveText(now);
    reply.signs = { ...reply.signs, verdict: null };
  };
  await guess('61%');
  await ask('And then?');
  await guess('77%');
  reply.block = reply.signs = null;
  await ask('Next one');
  expect(asked.at(-1).text).toContain('Backup idea: 77 of 100');
  expect(asked.at(-1).body.instructions).toContain('aim for about 100 words');
  await expect(page.locator('#studyTabKnow')).toContainText('77%');
  await shot('8-read');
  await tab(page, 'What I know');
  await expect(page.locator('#studyFoot')).toBeHidden();
  await shot('8-levels');

  // The reader's word goes first, and the whole thing can be switched off.
  await row.locator('input').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(level).toHaveText('76%');
  await page.keyboard.press('ArrowLeft'); // The slider is still the one in use.
  await expect(level).toHaveText('75%');
  await expect(page.locator('#studyShaky button')).toHaveCount(0);
  await row.locator('input').fill('10');
  await tab(page, 'Read');
  await expect(page.locator('#studyShaky button')).toHaveText(['Backup idea']);
  await shot('13-shaky');
  await ask('After a correction');
  expect(asked.at(-1).text).toContain('Backup idea: 10 of 100');
  await tab(page, 'Settings');
  await page.locator('#studyAdapt').uncheck();
  await tab(page, 'What I know');
  await expect(page.locator('#studyKnowNote')).toContainText('not following');
  await expect(row).toHaveCount(0);
  await tab(page, 'Read');
  await ask('Without levels');
  expect(asked.at(-1).text).not.toContain('of 100');
  expect(asked.at(-1).body.instructions).not.toMatch(/Fit the explanation|"signs"/);
  for (let i = 8; i <= 13; i++) await ask(`Question ${i}`);
  expect(noted.length).toBe(0);
  await tab(page, 'Settings');
  await page.locator('#studyAdapt').check();
  await tab(page, 'Read');

  // Older steps become notes, which replace them in what is sent.
  await ask('One more');
  await expect.poll(() => noted.length).toBe(1);
  expect(noted[0]).toContain('And then?');
  const saved = async () => JSON.parse(await readFile(join(dataDir, 'study', (await readdir(join(dataDir, 'study')))[0]), 'utf8'));
  await expect.poll(async () => (await saved()).notes.length).toBe(1);
  await ask('With notes');
  expect(asked.at(-1).text).toContain('They mixed up the max.');
  expect(asked.at(-1).text).not.toContain('And then?');
  // Removing a noted step takes the notes with it.
  await turns.filter({ hasText: 'And then?' }).getByRole('button', { name: 'Remove' }).click();
  await expect.poll(async () => (await saved()).notes.length).toBe(0);

  // The overview holds what other papers taught too, and stays when this one is opened again.
  const file = join(dataDir, 'topics.json'), learnt = JSON.parse(await readFile(file, 'utf8'));
  learnt.papers.other = { title: 'Another paper', events: [{ idea: 'Backup idea', did: 'met', time: 1 }, { idea: 'Entropy', did: 'right', time: 2 }] };
  await writeFile(file, JSON.stringify(learnt));
  await openPaper();
  await page.locator('#studyButton').click();
  await expect(level).toHaveText('10%');
  await tab(page, 'What I know');
  await page.locator('#studyTopicsButton').click();
  const list = page.locator('#topicsList');
  await expect(list.locator('.topic-head').first()).toContainText('Reinforcement learning');
  await expect(list.locator('.topic-head').first()).toContainText('10%');
  await expect(list).toContainText('Another paper');
  await expect(list.locator('.study-level', { hasText: 'Entropy' })).toContainText('61%');
  await shot('9-topics');
  await list.locator('.study-level', { hasText: 'Entropy' }).locator('input').fill('80');
  await list.getByRole('button', { name: 'Forget Backup idea' }).click();
  await expect(list).not.toContainText('Backup idea');
  await expect.poll(async () => JSON.parse(await readFile(file, 'utf8')).sets.entropy?.value).toBe(80);
  expect(JSON.parse(await readFile(file, 'utf8')).papers.other.events.length).toBe(2); // Merged, not overwritten.
  await page.locator('#closeTopics').click();
  expect(errors).toEqual([]);
}));
test('tricky sentences are marked, and the reader is caught up after a break', ({ page, context }) => studying({ page, context }, async ({ dataDir, fake, errors, asked, looked, reply, openPaper, shot }) => {
  const quote = process.env.STUDY_PAPER ? null : 'The dominant sequence transduction models';
  reply.spots = { 0: [{ quote: quote ?? 'x', why: 'What is transduction?' }] };
  await signIn({ page, context, fake, openPaper });
  await expect(page.locator('#studySpotList button')).toHaveText(['What is transduction?']);
  await expect(page.locator('.mark.passage-spot').first()).toBeAttached();
  await shot('10-spots');
  // Pointing at the question shows its whole sentence, not only the words that were quoted.
  const area = name => page.locator(`.mark.${name}`).evaluateAll(all => all.reduce((sum, m) => sum + m.getBoundingClientRect().width, 0));
  await page.locator('#studySpotList button').hover();
  await expect(page.locator('.mark.passage-quote').first()).toBeAttached();
  expect(await area('passage-quote')).toBeGreaterThan(await area('passage-spot') * 2);
  await shot('15-whole-sentence');
  await page.locator('#studyLook').hover();
  await expect(page.locator('.mark.passage-quote')).toHaveCount(0);
  expect(looked.length).toBe(1);
  await tab(page, 'Settings');
  await page.locator('#studyHelp').uncheck();
  await expect(page.locator('#studySpots')).toBeHidden();
  await expect(page.locator('.mark.passage-spot')).toHaveCount(0);
  await page.locator('#studyHelp').check();
  await tab(page, 'Read');
  await expect(page.locator('.mark.passage-spot').first()).toBeAttached();
  await page.locator('#studyIRead').click();
  await expect(page.locator('.study-turn')).toHaveCount(1);
  await page.locator('#studyTricky .study-topic', { hasText: 'What is transduction?' }).click();
  await expect(page.locator('.study-turn')).toHaveCount(2);
  expect(asked.at(-1).text).toContain(`in its context: "${quote}"`);
  await expect(page.locator('#studyTricky .study-topic', { hasText: 'What is transduction?' })).toHaveCount(0);
  await expect(page.locator('#studyRecap')).toBeHidden();
  expect(looked.length).toBe(1); // Asked once for these passages.

  // Two days later, once the last answer has been looked at.
  const latest = async () => JSON.parse(await readFile(join(dataDir, 'study', (await readdir(join(dataDir, 'study')))[0]), 'utf8')).turns.at(-1);
  await expect.poll(async () => Array.isArray((await latest()).ideas)).toBe(true);
  const file = join(dataDir, 'study', (await readdir(join(dataDir, 'study')))[0]), saved = JSON.parse(await readFile(file, 'utf8'));
  for (const turn of saved.turns) turn.time -= 48 * 3600e3;
  await writeFile(file, JSON.stringify(saved));
  await openPaper();
  await page.locator('#studyButton').click();
  await expect(page.locator('#studyRecapWhere')).toContainText('2 days');
  await page.locator('#studyCatchUp').click();
  await expect(page.locator('#studyRecapText em')).toHaveText('backup');
  await expect(page.locator('#studyRecall p')).toBeHidden();
  await page.locator('#studyRecall summary').click();
  await expect(page.locator('#studyRecall p')).toHaveText('An update.');
  await shot('11-recap');
  await page.locator('#studyRecapClose').click();
  await expect(page.locator('#studyRecap')).toBeHidden();
  expect(errors).toEqual([]);
}));
/** The saved conversation as it would be found `hours` later. */
async function later(dataDir, hours, change = () => {}) {
  const folder = join(dataDir, 'study'), read = async () => { const [name] = await readdir(folder); return JSON.parse(await readFile(join(folder, name), 'utf8')); };
  await expect.poll(async () => Array.isArray((await read()).turns.at(-1)?.ideas)).toBe(true); // The last thing written after a step.
  const saved = await read();
  for (const turn of saved.turns) turn.time -= hours * 3600e3;
  change(saved);
  await writeFile(join(folder, (await readdir(folder))[0]), JSON.stringify(saved));
}
test('the only question can be removed after a break, and every button goes on working', ({ page, context }) => studying({ page, context }, async ({ dataDir, fake, errors, reply, openPaper }) => {
  await signIn({ page, context, fake, openPaper });
  await page.locator('#studyIRead').click();
  await expect(page.locator('.study-turn')).toHaveCount(1);
  await later(dataDir, 5);
  await openPaper();
  await page.locator('#studyButton').click();
  await expect(page.locator('#studyRecapWhere')).toContainText('5 hours');
  const remove = page.locator('.study-turn').getByRole('button', { name: 'Remove' });
  await remove.click();
  await expect(page.locator('.study-turn')).toHaveCount(0);
  await expect(page.locator('#studyRecap')).toBeHidden(); // Nothing is left to look back on.
  await expect(page.locator('#studyRead')).toBeVisible();
  await page.locator('.study-removed').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.study-turn')).toHaveCount(1);
  await remove.click();
  await page.locator('#studyNextPassage').click();
  await expect(page.locator('#studyWhere')).toContainText('Passage 2 of');
  await page.locator('#studyPrevious').click();
  await expect(page.locator('#studyWhere')).toContainText('Passage 1 of');
  await page.locator('#studyStuck').click();
  await expect(page.locator('.study-turn')).toHaveCount(1);
  // Stopping, also after a removal, frees the panel.
  reply.hold = [{ type: 'response.output_text.delta', delta: 'Half' }, { wait: 20000 }];
  await page.locator('#studyAsk').fill('Why?');
  await page.locator('#studySend').click();
  await expect(page.locator('#studyDraft')).toContainText('Half');
  await expect(remove).toBeDisabled();
  await page.locator('#studyStop').click();
  await expect(remove.first()).toBeEnabled();
  expect(errors).toEqual([]);
}));
test('an answer that hangs on in a closed paper does not block the next one', ({ page, context }) => studying({ page, context }, async ({ fake, errors, reply, openPaper }) => {
  await signIn({ page, context, fake, openPaper });
  await page.locator('#studyIRead').click();
  await expect(page.locator('.study-turn')).toHaveCount(1);
  // The answer never comes, and does not notice that it was stopped.
  await page.evaluate(() => { const real = window.fetch; window.fetch = (url, options) => String(url).includes('chatgpt/study') ? new Promise(() => {}) : real(url, options); });
  await page.locator('#studyAsk').fill('Why?');
  await page.locator('#studySend').click();
  await expect(page.locator('#studyDraft')).toHaveText('Thinking…');
  await page.locator('#studyStop').click();
  await expect(page.locator('#studyDraftBox')).toBeHidden();
  await page.locator('.study-turn').getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.study-turn')).toHaveCount(0);
  expect(errors).toEqual([]);
}));
// The same clicks each time: a failure can be repeated with its seed.
for (const seed of (process.env.STUDY_SEEDS || '1,2,3,4,5,6').split(',').map(Number)) test(`no order of clicks breaks Study mode (${seed})`, ({ page, context }) => studying({ page, context }, async ({ dataDir, fake, errors, reply, openPaper }) => {
  reply.block = { topics: [{ label: 'One', quote: '' }, { label: 'Two', quote: '' }], predict: { question: 'What if?', answer: 'So.' } };
  await signIn({ page, context, fake, openPaper });
  await page.locator('#studyIRead').click();
  await expect(page.locator('.study-turn')).toHaveCount(1);
  await later(dataDir, 5);
  // Back after a break, to a paper with one question.
  await openPaper();
  await page.locator('#studyButton').click();
  await expect(page.locator('#studyRecap')).toBeVisible();
  const done = await page.evaluate(async seed => {
    const next = () => (seed = seed * 48271 % 2147483647) / 2147483647, done = [];
    for (let i = 0; i < 60; i++) {
      const open = document.querySelector('dialog[open]') ?? document.querySelector('#studyPanel');
      const all = [...open.querySelectorAll('button, input[type=checkbox], input[type=range]')].filter(b => !b.disabled && b.checkVisibility() && !['studyClose'].includes(b.id));
      if (!all.length) break;
      // What changes the conversation is chosen more often than its many small buttons.
      const main = all.filter(b => /^(Remove|Undo|Previous version|Explain)$/.test(b.textContent)), from = main.length && next() < .25 ? main : all;
      const one = from[Math.floor(next() * from.length)];
      for (const box of open.querySelectorAll('textarea')) if (box.checkVisibility() && next() < .3) box.value = 'Some words';
      done.push(one.id || one.textContent.slice(0, 30));
      if (one.type === 'range') { one.value = 60; one.dispatchEvent(new Event('change')); } else one.click();
      await new Promise(r => setTimeout(r, next() < .5 ? 0 : 60));
    }
    return done;
  }, seed);
  expect(errors, `seed ${seed}, after: ${done.slice(-8).join(' → ')}`).toEqual([]);
  await page.evaluate(() => { for (const d of document.querySelectorAll('dialog[open]')) d.close(); });
  // Still alive: it can go to another passage, and come to rest.
  if (await page.locator('#studyStop').isVisible()) await page.locator('#studyStop').click({ timeout: 2000 }).catch(() => {});
  await expect(page.locator('#studyDraftBox')).toBeHidden();
  await tab(page, 'Read');
  const where = await page.locator('#studyWhere').textContent();
  await page.locator(await page.locator('#studyNextPassage').isEnabled() ? '#studyNextPassage' : '#studyPrevious').click();
  await expect(page.locator('#studyWhere')).not.toHaveText(where);
}));
/** A PDF with one passage on each page. */
async function longPaper(pages) {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let p = 1; p <= pages; p++) {
    const sheet = pdf.addPage([612, 792]);
    for (let i = 0; i < 9; i++) sheet.drawText(`${i ? 'and' : `Page${p} says that`} the learned value stays below its true value for every policy${i === 8 ? '.' : ''}`, { x: 72, y: 700 - i * 14, size: 11, font });
  }
  return { name: 'long.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) };
}
test('passages can be skipped and discussed later, in a long PDF too', ({ page, context }) => studying({ page, context }, async ({ fake, errors, asked, openPaper, shot }) => {
  const where = page.locator('#studyWhere'), turns = page.locator('.study-turn'), next = page.locator('#studyNext');
  await signIn({ page, context, fake, openPaper });
  await expect(page.locator('#studyRead')).toBeVisible();
  // Nothing was explained, and the reader can go on, go back and ask.
  await expect(page.locator('#studyBack')).toBeDisabled();
  await shot('13-skip');
  await next.click();
  await next.click();
  await expect(where).toContainText('Passage 3 of');
  await expect(page.locator('#studyDone')).toHaveJSProperty('value', 0); // Skipped is not finished.
  await page.locator('#studyAsk').fill('About three?');
  await page.locator('#studySend').click();
  await expect(turns).toHaveCount(1);
  await expect(page.locator('#studyIRead')).toBeVisible(); // The passage itself can still be explained.
  await shot('14-asked-first');
  await page.locator('#studyBack').click();
  await expect(where).toContainText('Passage 2 of');
  await page.locator('#studyIRead').click();
  await expect(turns).toHaveCount(1);
  expect(asked.at(-1).text).toMatch(/a later passage[^]*About three\?/);
  await expect(page.locator('#studyRead')).toBeHidden();

  // A long PDF is read in two parts, which make one paper.
  await page.locator('#fileInput').setInputFiles(await longPaper(60));
  await expect(page.locator('#fileName')).toContainText('long');
  await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
  await page.locator('#studyButton').click();
  await page.locator('#studyStart').click();
  await expect(where).toHaveText('Passage 1 of 60');
  await page.locator('#studySection').selectOption({ index: 0 });
  for (let i = 0; i < 20; i++) await next.click();
  await expect(where).toHaveText('Passage 21 of 60');
  await page.locator('#studyIRead').click();
  await expect(turns).toHaveCount(1);
  expect(asked.at(-1).text).toContain('Page21 says');

  // Opened again in the middle, it shows that place before all pages are read, and keeps it after.
  await page.goto(page.url());
  await page.locator('#fileInput').setInputFiles(await longPaper(60));
  await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
  await page.evaluate(() => { const where = document.querySelector('#studyWhere'); window.places = []; new MutationObserver(() => window.places.push(where.textContent)).observe(where, { childList: true }); });
  await page.locator('#studyButton').click();
  await expect(where).toHaveText('Passage 21 of 60');
  expect(await page.evaluate(() => window.places.filter(Boolean)[0])).toBe('Page 21 · reading the other pages…');
  await expect(page.locator('#studyExcerpt')).toContainText('Page21 says');
  await expect(turns).toHaveCount(1);
  await page.locator('#studyBack').click();
  await expect(turns).toHaveCount(0);
  await expect(page.locator('#studyIRead')).toBeEnabled();
  expect(errors).toEqual([]);
}));
test('the website has no Study mode', async ({ page }) => {
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
  await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
  await expect(page.locator('#studyButton')).toBeHidden();
});
test.describe('with Claude', () => {
  test.skip(process.platform === 'win32', 'The stand-in is a script');
  const program = resolve('tests/fake-claude.mjs');
  let log;
  test.beforeEach(async () => { log = join(await mkdtemp(join(tmpdir(), 'margin-study-claude-')), 'asked.json'); process.env.FAKE_CLAUDE_LOG = log; });
  test.afterEach(async () => { delete process.env.FAKE_CLAUDE_LOG; await rm(join(log, '..'), { recursive: true, force: true }); });
  const toClaude = async () => (await readFile(`${log}.all`, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(line => JSON.parse(line)).map(({ args, input }) => {
    const after = name => args[args.indexOf(name) + 1];
    return { instructions: after('--system-prompt'), model: after('--model'), effort: args.includes('--effort') ? after('--effort') : '', content: input.message.content };
  });

  test('Claude alone is enough to study, and can be found later', ({ page, context }) => {
    const claude = { program: null };
    return studying({ page, context, claude }, async ({ fake, errors, openPaper, shot }) => {
      await openPaper();
      await page.locator('#studyButton').click();
      await expect(page.locator('#studySignIn')).toBeVisible();
      await expect(page.locator('#studyWho')).toBeHidden();
      await page.locator('#studyContinue').click();
      await expect(page.locator('#claudeSetupText')).toContainText('install Claude Code');
      claude.program = program;
      await page.locator('#claudeAgain').click();
      await expect(page.locator('#claudeSetupText')).toContainText('Signed in');
      await page.locator('#closeSettings').click();
      await expect(page.locator('#studySignIn')).toBeHidden();
      await expect(page.locator('#studyModel option')).toHaveText(['Claude Sonnet 7', 'Claude Sonnet 5.6', 'Claude Sonnet 5.5', 'Claude Sonnet 5', 'Claude Opus 7.1', 'Claude Opus 5.6', 'Claude Opus 5', 'Claude Haiku 6.5', 'Claude Haiku 5.5', 'Claude Haiku 4.5']);
      await expect(page.locator('#studyIntroText')).toContainText('Then Claude explains it');
      await page.locator('#studyModel').selectOption({ label: 'Claude Sonnet 7' });
      await page.locator('#studyEffort').selectOption('medium');
      await shot('claude-intro');
      await page.locator('#studyStart').click();
      await expect(page.locator('#studyLook')).toHaveText('What problem is named here?');
      await page.locator('#studyIRead').click();
      await expect(page.locator('.study-turn')).toHaveCount(1);
      await expect(page.locator('.study-turn')).toContainText('It is so');
      await expect(page.locator('#studyPredictText')).toHaveText('What is a backup?');
      await shot('claude-step');
      const sent = await toClaude(), step = sent.find(s => s.content.at(-1).text.includes('## '));
      expect(sent[0].instructions).toMatch(/^You prepare/);
      expect([step.model, step.effort]).toEqual(['claude-sonnet-7', 'medium']);
      await tab(page, 'Settings');
      await expect(page.locator('#studyWho')).toBeVisible();
      await expect(page.locator('#studyUsage')).toContainText('Margin today with Claude');
      // The choice is still there after opening Margin again.
      await openPaper();
      await page.locator('#studyButton').click();
      await expect(page.locator('.study-turn')).toHaveCount(1);
      await expect(page.locator('#studyModel')).toHaveValue('claude:claude-sonnet-7');
      await expect(page.locator('#studyEffort')).toHaveValue('medium');
      expect(fake.requests?.filter(r => String(r.url ?? r).includes('/responses')) ?? []).toEqual([]);
      expect(errors).toEqual([]);
    });
  });
  test('the model can go from ChatGPT to Claude in the middle of a paper', ({ page, context }) => studying({ page, context, claude: { program } }, async ({ errors, fake, asked, openPaper, shot }) => {
    await context.route('https://auth.openai.com/**', route => route.fulfill({ status: 302, headers: { location: fake.approve(route.request().url()) } }));
    await openPaper();
    await page.keyboard.press('q'); await page.keyboard.press('q');
    await page.locator('#aiAccountsOpen').click();
    await approve({ page, context });
    await page.getByRole('button', { name: 'Got it' }).click();
    await page.locator('#closeSettings').click();
    // The question panel has the same menu, and everything around it follows the choice.
    await expect(page.locator('#aiModel option')).toHaveText(['Big model', 'Small model', 'Claude Sonnet 7', 'Claude Sonnet 5.6', 'Claude Sonnet 5.5', 'Claude Sonnet 5', 'Claude Opus 7.1', 'Claude Opus 5.6', 'Claude Opus 5', 'Claude Haiku 6.5', 'Claude Haiku 5.5', 'Claude Haiku 4.5']);
    await expect(page.locator('#aiAsk')).toHaveText('Ask AI');
    await page.locator('#askQuestion').fill('Which one?');
    await shot('ask-chatgpt');
    await page.locator('#aiModel').selectOption({ label: 'Claude Sonnet 7' });
    await expect(page.locator('#aiAsk')).toHaveText('Ask AI');
    await expect(page.locator('#aiPictures')).toBeHidden();
    await page.locator('#aiAsk').click();
    await expect(page.locator('#askAnswer')).toHaveValue('It is **so**, with $x^2$.');
    await shot('ask-claude');
    await page.locator('#aiModel').selectOption({ label: 'Big model' });
    await expect(page.locator('#aiUsage')).toBeHidden(); // Each service has its own count.
    await rm(`${log}.all`);
    await page.locator('#studyButton').click();
    await expect(page.locator('#studyModel optgroup')).toHaveCount(2);
    await expect(page.locator('#studyModel option')).toHaveText(['Big model', 'Small model', 'Claude Sonnet 7', 'Claude Sonnet 5.6', 'Claude Sonnet 5.5', 'Claude Sonnet 5', 'Claude Opus 7.1', 'Claude Opus 5.6', 'Claude Opus 5', 'Claude Haiku 6.5', 'Claude Haiku 5.5', 'Claude Haiku 4.5']);
    await page.locator('#studyStart').click();
    await page.locator('#studyIRead').click();
    await expect(page.locator('.study-turn')).toHaveCount(1);
    expect(asked).toHaveLength(1);
    expect(await toClaude()).toEqual([]);
    await page.locator('#studyModel').selectOption({ label: 'Claude Opus 7.1' });
    await page.locator('#studyAsk').fill('And why?');
    await page.locator('#studySend').click();
    await expect(page.locator('.study-turn')).toHaveCount(2);
    await shot('claude-both');
    expect(asked).toHaveLength(1);
    const question = (await toClaude()).find(s => s.content.at(-1).text.includes('And why?'));
    expect(question.model).toBe('claude-opus-7-1');
    expect(question.content.at(-1).text).toContain('Explanation 1'); // It is told what ChatGPT explained.
    // When the chosen service goes away, the reader is told before the other one takes over.
    await page.locator('#studyModel').selectOption({ label: 'Small model' });
    await page.evaluate(() => document.getElementById('aiSignOut').click());
    await expect(page.locator('#studyMessage')).toHaveText('ChatGPT is not available now. If you go on, Claude explains.');
    await expect(page.locator('#studyModel option')).toHaveCount(10);
    expect(errors).toEqual([]);
  }));
});
