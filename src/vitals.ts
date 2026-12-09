type Report = (name: string, value: number, extra?: Record<string, unknown>) => void;

/** LCP, CLS, INP (approx.), FCP and TTFB via PerformanceObserver, no dependencies. */
export function observeVitals(report: Report): () => void {
  if (typeof PerformanceObserver === 'undefined') return () => {};
  const observers: PerformanceObserver[] = [];
  const watch = (type: string, cb: (list: PerformanceObserverEntryList) => void) => {
    try {
      const po = new PerformanceObserver(cb);
      po.observe({ type, buffered: true } as PerformanceObserverInit);
      observers.push(po);
    } catch {
      /* entry type not supported */
    }
  };

  let lcp = 0;
  let cls = 0;
  let inp = 0;
  watch('largest-contentful-paint', (l) => {
    const e = l.getEntries();
    lcp = e[e.length - 1]?.startTime ?? lcp;
  });
  watch('layout-shift', (l) => {
    for (const e of l.getEntries() as any[]) if (!e.hadRecentInput) cls += e.value;
  });
  watch('event', (l) => {
    for (const e of l.getEntries() as any[]) if (e.interactionId) inp = Math.max(inp, e.duration);
  });
  watch('paint', (l) => {
    for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') report('FCP', Math.round(e.startTime));
  });

  const nav = performance.getEntriesByType?.('navigation')?.[0] as PerformanceNavigationTiming | undefined;
  if (nav) report('TTFB', Math.round(nav.responseStart));

  let sent = false;
  const final = () => {
    if (sent || document.visibilityState !== 'hidden') return;
    sent = true;
    if (lcp) report('LCP', Math.round(lcp));
    report('CLS', Math.round(cls * 1000) / 1000);
    if (inp) report('INP', Math.round(inp));
  };
  document.addEventListener('visibilitychange', final, true);
  return () => {
    observers.forEach((o) => o.disconnect());
    document.removeEventListener('visibilitychange', final, true);
  };
}
