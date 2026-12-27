// Rewriting a PDF takes a moment; here it never interrupts reading.
import { embedMarks, extractMarks } from './pdf-marks.js';
const jobs = {
  embed: ({ bytes, marks, options }) => embedMarks(bytes, marks, options),
  extract: ({ bytes }) => extractMarks(bytes),
};
onmessage = async ({ data: { id, job, input } }) => {
  try {
    const result = await jobs[job](input);
    postMessage({ id, result }, [result.bytes.buffer]);
  } catch (error) { postMessage({ id, error: error.message }); }
};
