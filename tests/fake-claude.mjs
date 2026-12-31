#!/usr/bin/env node
/** Stands in for Claude Code. What it does follows from the question; what it got is written beside it. */
import { appendFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2), out = value => process.stdout.write(JSON.stringify(value) + '\n');
if (args[0] === '--version') { console.log('2.1.245 (Claude Code)'); process.exit(); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: process.env.FAKE_CLAUDE !== 'signed-out', email: 'reader@example.com', subscriptionType: 'pro' })); process.exit(); }
let input = '';
for await (const chunk of process.stdin) {
  input += chunk;
  if (!input.startsWith('{"type":"control_request"')) continue;
  if (process.env.FAKE_CLAUDE === 'old') process.exit(1);
  const efforts = { supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'max'] };
  out({ type: 'control_response', response: { subtype: 'success', request_id: 'models', response: { models: [
    { value: 'default', resolvedModel: 'claude-sonnet-7', displayName: 'Default (recommended)', description: 'Sonnet 7 · Efficient', ...efforts },
    { value: 'sonnet', resolvedModel: 'claude-sonnet-7', displayName: 'Sonnet', description: 'Sonnet 7 · Efficient', ...efforts },
    { value: 'claude-fable-7[1m]', resolvedModel: 'claude-fable-7', displayName: 'Fable', description: 'Fable 7 · Most capable · Requires usage credits', ...efforts },
    { value: 'opus', resolvedModel: 'claude-opus-7-1', displayName: 'Opus', description: 'Opus 7.1 · Complex tasks', ...efforts },
    { value: 'haiku', resolvedModel: 'claude-haiku-6-5-20300101', displayName: 'Haiku', description: 'Haiku 6.5 · Fastest' }] } } });
  process.exit();
}
writeFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ args, input: JSON.parse(input), key: process.env.ANTHROPIC_API_KEY ?? null, inside: process.env.CLAUDECODE ?? null }));
const system = args[args.indexOf('--system-prompt') + 1];
appendFileSync(`${process.env.FAKE_CLAUDE_LOG}.all`, JSON.stringify({ args, input: JSON.parse(input) }) + '\n');
const question = JSON.parse(input).message.content.at(-1).text;
const text = t => out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } });
out({ type: 'system', subtype: 'init', tools: [] });
if (question.includes('LIMIT')) { out({ type: 'result', subtype: 'success', is_error: true, result: 'You have reached your limit' }); process.exit(1); }
if (question.includes('OLD')) { console.error("error: unknown option '--safe-mode'"); process.exit(1); }
if (system.startsWith('You prepare')) text(JSON.stringify({ gist: 'The gist.', concepts: [{ name: 'Backup idea', means: 'It backs up.', at: 0, used: [0, 1] }], symbols: [], look: { 0: 'What problem is named here?' } }));
else if (/^You (keep|help someone who is about)/.test(system)) text('{}');
else {
text('It is **so**, ');
if (question.includes('SLOW')) await new Promise(done => setTimeout(done, 60000));
text('with $x^2$.');
if (question.includes('## ')) text('\n\n```study\n{"topics":[],"predict":{"question":"What is a backup?","answer":"An update."}}\n```');
}
out({ type: 'result', subtype: 'success', is_error: false, usage: { input_tokens: 100, cache_read_input_tokens: 20, output_tokens: 5 } });
