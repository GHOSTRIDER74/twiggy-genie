// Smooth bursty SSE chunks without waiting for the end of the answer.
export function proseBuffer(element, afterPaint) {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let pending = "",
    frame = 0,
    last = 0,
    resolve;
  function paint(text) {
    if (!text) return;
    element.append(document.createTextNode(text));
    afterPaint();
  }
  function flush() {
    cancelAnimationFrame(frame);
    frame = 0;
    paint(pending);
    pending = "";
    resolve?.();
    resolve = undefined;
  }
  function tick(now) {
    if (document.hidden || motion.matches) return flush();
    const parts = Array.from(segmenter.segment(pending), (x) => x.segment);
    // Drain even a large burst in well under a second, independent of frame rate.
    const elapsed = Math.max(0, now - last);
    const count = Math.floor(elapsed * Math.max(0.09, parts.length / 180));
    if (count) {
      paint(parts.slice(0, count).join(""));
      pending = parts.slice(count).join("");
      last = now;
    }
    if (!pending) return flush();
    frame = requestAnimationFrame(tick);
  }
  const visibility = () => {
    if (document.hidden) flush();
  };
  document.addEventListener("visibilitychange", visibility);
  return {
    push(text) {
      pending += text;
      if (motion.matches || document.hidden) return flush();
      if (!frame) {
        last = performance.now() - 16;
        frame = requestAnimationFrame(tick);
      }
    },
    reset() {
      pending = "";
      flush();
      element.replaceChildren();
    },
    async finish() {
      if (pending)
        await new Promise((done) => {
          resolve = done;
        });
    },
    dispose() {
      document.removeEventListener("visibilitychange", visibility);
      pending = "";
      flush();
    },
  };
}
