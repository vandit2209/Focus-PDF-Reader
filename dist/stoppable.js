/** The promise, or a refusal as soon as `signal` is aborted, even when the work itself never
 * notices. So Stop always gives the reader the panel back. */
export function stoppable(work, signal) {
  return new Promise((done, fail) => {
    const stop = () => fail(signal.reason);
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
    work.then(done, fail).finally(() => signal.removeEventListener('abort', stop));
  });
}
