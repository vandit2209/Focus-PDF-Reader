import { test, expect } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createClaudeCode } from '../scripts/claude-code.mjs';
import { createLibrary } from '../scripts/library.mjs';
import { createServer } from '../scripts/server.mjs';

test.skip(process.platform === 'win32', 'The stand-in is a script');
async function asking({ page }, { installed = true, state = '' }, run) {
  const dataDir = await mkdtemp(join(tmpdir(), 'margin-code-')), root = resolve('dist'), log = join(dataDir, 'asked.json'), errors = [], before = { ...process.env };
  Object.assign(process.env, { FAKE_CLAUDE_LOG: log, FAKE_CLAUDE: state, ANTHROPIC_API_KEY: 'sk-not-to-be-used', CLAUDECODE: '1' });
  let library, program = installed ? resolve('tests/fake-claude.mjs') : null;
  const server = createServer({ root, library: { handle: (...all) => library.handle(...all) } });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  library = createLibrary({ dataDir, port, root, find: async () => [], picker: null, claudeCode: createClaudeCode({ dataDir, find: async () => program }) });
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(`http://127.0.0.1:${port}`);
    await page.locator('#fileInput').setInputFiles('dist/sample.pdf');
    await expect(page.locator('.current-page[data-loaded=true]')).toBeVisible();
    await page.keyboard.press('q'); await page.keyboard.press('q');
    await run({ asked: async () => JSON.parse(await readFile(log, 'utf8')), install: () => { program = resolve('tests/fake-claude.mjs'); } });
    expect(errors).toEqual([]);
  } finally {
    for (const name of ['FAKE_CLAUDE_LOG', 'FAKE_CLAUDE', 'ANTHROPIC_API_KEY', 'CLAUDECODE']) if (name in before) process.env[name] = before[name]; else delete process.env[name];
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    await rm(dataDir, { recursive: true, force: true });
  }
}
test('Claude answers in the question panel, with nothing but the pages to work with', ({ page }) => asking({ page }, {}, async ({ asked }) => {
  await expect(page.locator('#aiAskBox')).toBeVisible();
  await expect(page.locator('#claudePanel')).toBeHidden();
  await expect(page.locator('#aiPictures')).toBeHidden(); // ChatGPT's alone.
  // Those Claude Code lists, and older ones it can run (not Opus 5.5, which needs a newer Claude Code). One that costs more than the plan is left out.
  await expect(page.locator('#aiModel option')).toHaveText(['Claude Sonnet 7', 'Claude Sonnet 5.6', 'Claude Sonnet 5.5', 'Claude Sonnet 5', 'Claude Opus 7.1', 'Claude Opus 5.6', 'Claude Opus 5', 'Claude Haiku 6.5', 'Claude Haiku 5.5', 'Claude Haiku 4.5']);
  await page.locator('#aiModel').selectOption({ label: 'Claude Haiku 6.5' });
  await expect(page.locator('#aiEffort')).toBeHidden(); // It has no levels.
  await page.locator('#aiAsk').click();
  await expect(page.locator('#aiMessage')).toHaveText('Write a question first.');
  await page.locator('#askQuestion').fill('Why?');
  await page.locator('#askAnswer').fill('My notes');
  await page.locator('#aiModel').selectOption({ label: 'Claude Opus 7.1' });
  await page.locator('#aiEffort').selectOption('low');
  await page.locator('#aiScope').selectOption('selection');
  await page.locator('#aiAsk').click();
  await expect(page.locator('#askAnswer')).toHaveValue('My notes\n\nIt is **so**, with $x^2$.');
  await expect(page.locator('#answerView strong')).toHaveText('so');
  await expect(page.locator('#aiAsk')).toHaveText('Ask AI');
  await expect(page.locator('#aiUsage')).toHaveText('This answer: 125 tokens (120 sent) · Margin today: 1 question, 125 tokens');
  const { args, input, key, inside } = await asked(), after = name => args[args.indexOf(name) + 1];
  expect([key, inside]).toEqual([null, null]);
  expect([after('--tools'), after('--disallowedTools'), after('--setting-sources'), after('--model'), after('--effort')]).toEqual(['', 'mcp__*', '', 'claude-opus-7-1', 'low']);
  for (const flag of ['--safe-mode', '--strict-mcp-config', '--no-session-persistence']) expect(args).toContain(flag);
  const { content } = input.message;
  expect(content.map(part => part.type)).toEqual(['text', 'image', 'text']);
  expect(Buffer.from(content[1].source.data, 'base64').subarray(0, 2).toString('hex')).toBe('ffd8');
  expect(content[2].text).toMatch(/--- Page 1 ---[^]*Marked sentence \(page 1\):[^]*Question:\nWhy\?$/);
  expect(args.join(' ')).not.toContain('Why?');
  // More pages go as text alone, and none as a picture when that is off.
  const kinds = async () => (await asked()).input.message.content.map(part => part.type);
  await page.locator('#aiScope').selectOption('near');
  for (const [on, expected] of [[true, ['text', 'image', 'text']], [false, ['text']]]) {
    await page.locator('#aiImages').setChecked(on);
    const written = await page.locator('#askAnswer').inputValue();
    await page.locator('#aiAsk').click();
    await expect(page.locator('#askAnswer')).not.toHaveValue(written);
    expect(await kinds()).toEqual(expected);
    expect((await asked()).input.message.content.at(-1).text).toContain('--- Page 2 ---');
  }
}));
test('an answer can be stopped, and trouble is explained', ({ page }) => asking({ page }, {}, async () => {
  await page.locator('#askQuestion').fill('SLOW');
  await page.locator('#aiAsk').click();
  await expect(page.locator('#aiDraft strong')).toHaveText('so');
  await expect(page.locator('#aiAsk')).toHaveText('Stop');
  await page.locator('#aiAsk').click();
  await expect(page.locator('#askAnswer')).toHaveValue('It is **so**,');
  for (const [question, message] of [['LIMIT', 'Claude could not answer: You have reached your limit'], ['OLD', 'too old']]) {
    await page.locator('#askQuestion').fill(question);
    await page.locator('#aiAsk').click();
    await expect(page.locator('#aiMessage')).toContainText(message);
    await expect(page.locator('#aiAsk')).toHaveText('Ask AI');
  }
  await expect(page.locator('#askAnswer')).toHaveValue('It is **so**,');
}));
test('Settings says what Claude needs, finds it once it is there, and can switch it off', ({ page }) => asking({ page }, { installed: false }, async ({ install }) => {
  await expect(page.locator('#aiAskBox')).toBeHidden();
  await expect(page.locator('#claudePanel')).toBeVisible();
  await page.locator('#aiConnectOpen').click();
  await expect(page.locator('#claudeSetupText')).toContainText('install Claude Code');
  await expect(page.locator('#claudeUseRow')).toBeHidden();
  install();
  await page.locator('#claudeAgain').click();
  await expect(page.locator('#claudeSetupText')).toHaveText('Signed in through Claude Code on this computer, with your Pro plan.');
  await page.locator('#claudeUse').uncheck();
  await expect(page.locator('#claudeSetupText')).toContainText('Off.');
  await page.locator('#closeSettings').click();
  await expect(page.locator('#aiAskBox')).toBeHidden();
  await page.locator('#aiConnectOpen').click();
  await page.locator('#claudeUse').check();
  await expect(page.locator('#claudeSetupText')).toContainText('Signed in');
  await page.locator('#closeSettings').click();
  await expect(page.locator('#aiAskBox')).toBeVisible();
}));
test('a signed-out Claude Code is not asked', ({ page }) => asking({ page }, { state: 'signed-out' }, async () => {
  await page.locator('#aiConnectOpen').click();
  await expect(page.locator('#claudeSetupText')).toContainText('not signed in');
  await expect(page.locator('#aiAskBox')).toBeHidden();
}));
test('a Claude Code too old to list its models still offers the usual ones', ({ page }) => asking({ page }, { state: 'old' }, async () => {
  await expect(page.locator('#aiModel option')).toHaveText(['Claude Sonnet', 'Claude Opus', 'Claude Haiku']);
}));
