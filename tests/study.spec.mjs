import { test, expect } from '@playwright/test';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createLibrary } from '../scripts/library.mjs';
import { createServer } from '../scripts/server.mjs';
import { createChatGPT } from '../scripts/chatgpt.mjs';
import { fakeOpenAI } from './fake-openai.mjs';

const PAPER = process.env.STUDY_PAPER || 'tests/math-paper.pdf', SHOTS = process.env.STUDY_SHOTS;
const answer = (text, block) => [{ type: 'response.output_text.delta', delta: text }, ...(block ? [{ type: 'response.output_text.delta', delta: `\n\n\`\`\`study\n${JSON.stringify(block)}\n\`\`\`` }] : []),
  { type: 'response.completed', response: { usage: { input_tokens: 900, output_tokens: 100, total_tokens: 1000 } } }];

test('study a paper: try, explain, go deeper, predict, move on, and come back later', async ({ page, context }) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'margin-study-')), root = resolve('dist'), fake = fakeOpenAI(), errors = [];
  let library, block = null, hold = null;
  const asked = [];
  fake.reply = body => {
    const input = body.input[0].content, text = typeof input === 'string' ? input : input.at(-1).text;
    if (body.instructions.startsWith('You prepare')) return answer(JSON.stringify({ gist: 'The gist.', concepts: [{ name: 'Backup idea', means: 'It backs up.', at: 0, used: [0, 1] }], symbols: [], look: { 0: 'What problem is named here?' } }));
    asked.push({ text, body });
    return hold ?? answer(`Explanation ${asked.length} with $x^2$.`, block);
  };
  const server = createServer({ root, library: { handle: (...args) => library.handle(...args) } });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  library = createLibrary({ dataDir, port, root, find: async () => [], picker: null, chatgpt: createChatGPT({ dataDir, fetch: fake.fetch }) });
  page.on('pageerror', e => errors.push(e.message));
  const openPaper = async () => {
    await page.goto(`http://127.0.0.1:${port}`);
    await page.locator('#fileInput').setInputFiles(PAPER);
    await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
  };
  const shot = name => SHOTS && page.screenshot({ path: join(SHOTS, `${name}.png`) });
  try {
    await context.route('https://auth.openai.com/**', route => route.fulfill({ status: 302, headers: { location: fake.approve(route.request().url()) } }));
    await openPaper();
    await page.locator('#studyButton').click();
    await expect(page.locator('#studyStart')).toBeDisabled(); // Not signed in.
    await page.locator('#studyContinue').click();
    await page.getByRole('button', { name: 'Got it' }).click();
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
    block = { topics: [{ label: 'Why the backup matters', quote }, { label: 'What a policy is', quote: '' }], predict: { question: 'What if it were zero?', answer: 'Nothing changes.' } };
    await page.locator('#studyThought').fill('It says values are too high');
    await page.locator('#studyIRead').click();
    await expect(page.locator('#studyTurns .answer-view')).toHaveCount(1);
    await expect(page.locator('#studyTurns .katex')).toHaveCount(1);
    await expect(page.locator('#studyTurns')).not.toContainText('topics');
    expect(asked[0].text).toContain('It says values are too high');
    expect(asked[0].text).toContain('Backup idea: It backs up.');
    expect(asked[0].body.reasoning).toEqual({ effort: 'low' });
    await expect(page.locator('.study-topic')).toHaveText(['Why the backup matters', 'What a policy is']);
    await page.locator('.study-topic').first().hover();
    await expect(page.locator('.mark.passage-quote').first()).toBeAttached();
    await shot('3-choose');

    // A prediction, then a topic, a question and the focused sentence.
    block = null;
    await page.locator('#studyGuess').fill('It would stay the same');
    await page.locator('#studyCheck').click();
    await expect(page.locator('#studyTurns .answer-view')).toHaveCount(2);
    expect(asked[1].text).toContain('The answer you had in mind: Nothing changes.');
    await expect(page.locator('#studyPredict')).toBeHidden();
    await page.locator('.study-topic').first().click();
    await expect(page.locator('#studyTurns .answer-view')).toHaveCount(3);
    expect(asked[2].text).toContain('Explain this further: Why the backup matters');
    await expect(page.locator('.study-topic')).toHaveText(['What a policy is']);
    await page.locator('#studyAsk').fill('Why at all?');
    await page.locator('#studyAsk').press('Enter');
    await expect(page.locator('#studyTurns .answer-view')).toHaveCount(4);
    await expect(page.locator('#studyAsk')).toHaveValue('');
    await page.locator('#studySentence').click();
    await expect(page.locator('#studyTurns .answer-view')).toHaveCount(5);
    expect(asked[4].text).toMatch(/Explain this sentence of the paper in its context: "\S+/);

    // Stopping keeps what had arrived.
    hold = [{ type: 'response.output_text.delta', delta: 'Half an answer' }, { wait: 20000 }];
    await page.locator('#studyAsk').fill('Long one');
    await page.locator('#studySend').click();
    await expect(page.locator('#studyDraft')).toContainText('Half an answer');
    await page.locator('#studyStop').click();
    await expect(page.locator('#studyTurns')).toContainText('This answer was cut short.');
    hold = null;

    // On to the next passage, and back after reopening.
    await page.locator('#studyNext').click();
    await expect(page.locator('#studyWhere')).toContainText('Passage 2 of');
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
    expect(saved.turns.length).toBe(7);
    const maps = () => fake.requests.filter(r => r.body?.instructions?.startsWith('You prepare')).length;
    expect(maps()).toBe(1);
    await openPaper();
    await page.locator('#studyButton').click();
    await expect(page.locator('#studyWhere')).toContainText('Passage 2 of');
    await expect(page.locator('#studyTurns .answer-view')).toHaveCount(1);
    await expect(page.locator('#studyEffort')).toHaveValue('low');
    await page.locator('#studyPrevious').click();
    await expect(page.locator('#studyTurns .answer-view')).toHaveCount(6);
    expect(maps()).toBe(1); // The paper is read once.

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
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await rm(dataDir, { recursive: true, force: true });
  }
});
test('the website has no Study mode', async ({ page }) => {
  await page.goto('http://127.0.0.1:4273');
  await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
  await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
  await expect(page.locator('#studyButton')).toBeHidden();
});
