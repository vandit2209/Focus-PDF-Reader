/** Talks to extension/ as the Claude app does: MCP over its input and output. */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
export function startExtension(dataDir, program = 'extension/server/index.mjs') {
  const child = spawn(process.execPath, [program], { env: { ...process.env, ...(dataDir ? { MARGIN_DATA: dataDir } : {}) }, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map();
  let count = 0;
  createInterface({ input: child.stdout }).on('line', line => { const m = JSON.parse(line); waiting.get(m.id)?.(m); waiting.delete(m.id); });
  const ask = (method, params) => new Promise(done => { const id = ++count; waiting.set(id, done); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  return {
    ask, end: () => child.kill(),
    async use(name, args = {}) {
      const { result } = await ask('tools/call', { name, arguments: args });
      return { text: result.content.find(c => c.type === 'text')?.text, image: result.content.find(c => c.type === 'image'), failed: Boolean(result.isError) };
    },
  };
}
