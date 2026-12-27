let worker = null, next = 0;
const waiting = new Map();
function start() {
  worker = new Worker(new URL('./marks-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) job?.reject(Error(data.error)); else job?.resolve(data.result);
  };
  worker.onerror = event => {
    event.preventDefault?.();
    for (const job of waiting.values()) job.reject(Error('the PDF writer stopped unexpectedly'));
    waiting.clear();
    worker?.terminate();
    worker = null;
  };
}
/** Run a marks job off the main thread. `input.bytes` is handed over, not copied. */
export function marksJob(job, input) {
  if (!worker) start();
  return new Promise((resolve, reject) => {
    const id = ++next;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, job, input }, [input.bytes.buffer]);
  });
}
