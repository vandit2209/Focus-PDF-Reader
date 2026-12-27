/** Build continuous highlight bands without joining page/column/line gaps.
 * PDF baselines keep neighboring text lines separate; small math runs (scripts,
 * numerators, denominators) extend their equation's band instead of forming tiles.
 * All layout decisions use page pixels, then return zoom-independent coordinates.
 */
export function highlightRects(words, start, end, pages) {
  const byPage = new Map();
  const result = [];
  for (let i = start; i <= end; i++) {
    const word = words[i];
    if (!word) continue;
    const { width, height } = pages[word.page];
    for (const r of word.rects) {
      if (word.horizontal === false) {
        result.push({ page: word.page, ...r });
        continue;
      }
      const list = byPage.get(word.page) || [];
      list.push({
        x: r.x * width,
        y: r.y * height,
        right: (r.x + r.w) * width,
        bottom: (r.y + r.h) * height,
        baseline: (word.baseline ?? r.y + r.h * 0.8) * height,
        em: (word.em ?? r.h) * height,
        text: word.text,
      });
      byPage.set(word.page, list);
    }
  }
  for (const [page, fragments] of byPage) {
    const baselines = [];
    for (const r of fragments.sort((a, b) => a.baseline - b.baseline)) {
      let row = baselines.find(
        (line) =>
          Math.abs(line.baseline - r.baseline) <=
          Math.min(line.em, r.em) * 0.22,
      );
      if (!row) {
        row = { baseline: r.baseline, em: r.em, parts: [] };
        baselines.push(row);
      }
      row.parts.push(r);
    }
    // A shared baseline alone does not mean two columns belong to one band.
    const runs = [];
    for (const row of baselines) {
      let run;
      for (const r of row.parts.sort((a, b) => a.x - b.x)) {
        if (!run || r.x - run.right > Math.max(run.em, r.em) * 3) {
          run = {
            baseline: row.baseline,
            em: r.em,
            x: r.x,
            right: r.right,
            parts: [],
            id: runs.length,
          };
          runs.push(run);
        }
        run.parts.push(r);
        run.right = Math.max(run.right, r.right);
        run.em = Math.max(run.em, r.em);
      }
    }
    for (const run of runs) {
      run.weight = run.parts.reduce(
        (sum, r) => sum + Math.min(r.text.length, 12) * r.em,
        0,
      );
      run.text = run.parts.map((r) => r.text).join(" ");
      run.mathFragment = !/[\p{L}]{4}/u.test(run.text);
      run.relation = /[=≠≈≤≥<>]/u.test(run.text);
      if (run.relation) run.weight += run.em * 12;
      run.parent = run;
    }
    // Freeze baseline positions: growing boxes must not chain adjacent equations.
    for (const run of [...runs].sort(
      (a, b) => b.weight - a.weight || a.id - b.id,
    )) {
      let best = null,
        distance = Infinity;
      for (const anchor of runs) {
        if (anchor === run) continue;
        if (
          anchor.weight < run.weight ||
          (anchor.weight === run.weight && anchor.id > run.id)
        )
          continue;
        const dy = Math.abs(run.baseline - anchor.baseline);
        const small = run.em < anchor.em * 0.85;
        let root = anchor;
        while (root.parent !== root) root = root.parent;
        // A script on a numerator can attach through that numerator, but
        // full-size runs cannot chain one equation line into the next.
        if (
          anchor.parent !== anchor &&
          (!small || Math.abs(run.baseline - root.baseline) > root.em * 2)
        )
          continue;
        // Full-size text on a second baseline is normally a new line.
        // Treat it as a fraction only when a narrow, horizontally overlapping
        // partner sits on the other side of the equation baseline.
        const fractionPair =
          !small &&
          run.mathFragment &&
          !run.relation &&
          run.right - run.x < (anchor.right - anchor.x) * 0.75 &&
          runs.some(
            (other) =>
              other !== run &&
              other !== anchor &&
              other.mathFragment &&
              !other.relation &&
              (other.baseline - anchor.baseline) *
                (run.baseline - anchor.baseline) <
                0 &&
              Math.abs(other.baseline - anchor.baseline) <= anchor.em * 1.25 &&
              other.right - other.x < (anchor.right - anchor.x) * 0.75 &&
              Math.min(other.right, run.right) > Math.max(other.x, run.x),
          );
        if (dy > anchor.em * 1.25 || (!small && !fractionPair)) continue;
        const gap = Math.max(run.x - anchor.right, anchor.x - run.right, 0);
        if (
          gap > anchor.em * 1.5 ||
          run.right - run.x > anchor.right - anchor.x + anchor.em * 2
        )
          continue;
        if (dy < distance) {
          best = anchor;
          distance = dy;
        }
      }
      if (best) {
        run.parent = best;
        let root = best;
        while (root.parent !== root) root = root.parent;
        root.x = Math.min(root.x, run.x);
        root.right = Math.max(root.right, run.right);
      }
    }
    const groups = new Map();
    for (const run of runs) {
      let root = run;
      while (root.parent !== root) root = root.parent;
      const parts = groups.get(root) || [];
      parts.push(...run.parts);
      groups.set(root, parts);
    }
    const { width, height } = pages[page];
    for (const parts of groups.values()) {
      const x = Math.min(...parts.map((r) => r.x)),
        y = Math.min(...parts.map((r) => r.y));
      result.push({
        page,
        x: x / width,
        y: y / height,
        w: (Math.max(...parts.map((r) => r.right)) - x) / width,
        h: (Math.max(...parts.map((r) => r.bottom)) - y) / height,
      });
    }
  }
  return result;
}
