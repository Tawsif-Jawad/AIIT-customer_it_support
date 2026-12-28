/**
 * AIIT motion choreography with GSAP + ScrollTrigger, served locally from /assets/vendor/.
 *
 * Loaded without defer in <head>, after the deferred GSAP scripts are queued, so it can set the layout
 * class before the first paint. The work itself runs on DOMContentLoaded, when GSAP has executed.
 *
 * Landing (/):
 *   - Stage 01 (520vh) and Stage 02 (260vh) are each one timeline, 1:1 with their section (scrub: 1). Their
 *     progress drives the 3D scenes in scene-3d.js (`aiit:stage`, `aiit:fleet`), the chapter rails, the
 *     clip-path chapter copy, the meters and the stage HUD counters.
 *   - Headings are uncovered by scrubbed clip-path; 1px rules draw; grids enter with a staggered y + clip;
 *     the portal preview tilts flat with an edge sheen; a progress bar on the header tracks the whole page.
 * Workspace (/app): directional 180–320 ms tab transitions, staggered card/KPI/row entrances, counted
 *   metrics, live-card reveals and drawers that unroll.
 *
 * Without GSAP, or with prefers-reduced-motion, the pinned layouts are never switched on and every state
 * is shown at once.
 */
(() => {
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  if (!reduced.matches) root.classList.add('has-motion');

  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }
  const clipShown = 'inset(0% 0% 0% 0%)';
  const clipBelow = 'inset(100% 0% 0% 0%)';
  const clipAbove = 'inset(0% 0% 100% 0%)';
  const clamp01 = value => Math.min(1, Math.max(0, value));
  const span = (p, from, to) => { const t = clamp01((p - from) / (to - from)); return t * t * (3 - 2 * t); };
  window.aiitStageProgress = {};

  /* ------------------------------------------------------------------ landing */
  function landing(gsap, ScrollTrigger) {
    gsap.registerPlugin(ScrollTrigger);
    const stage = document.querySelector('[data-stage]');
    if (stage) pinnedStage(gsap, stage);
    const fleet = document.querySelector('[data-fleet]');
    if (fleet) fleetStage(gsap, fleet);

    // Whole-page reading progress on the header's bottom edge.
    const bar = document.querySelector('[data-read-progress]');
    if (bar) {
      ScrollTrigger.create({
        start: 0, end: 'max',
        onUpdate: self => { bar.style.transform = 'scaleX(' + self.progress.toFixed(4) + ')'; },
      });
    }

    // Editorial headings: uncovered as they are scrolled into the reading zone.
    for (const heading of gsap.utils.toArray('[data-wipe]')) {
      if (heading.closest('[data-fleet]')) continue;
      gsap.fromTo(heading, { clipPath: clipBelow, yPercent: 18 }, {
        clipPath: clipShown, yPercent: 0, ease: 'none',
        scrollTrigger: { trigger: heading, start: 'top 96%', end: 'top 62%', scrub: 0.6 },
      });
    }
    // Structural 1px rules draw from left to right, cell by cell.
    for (const grid of gsap.utils.toArray('[data-rule]')) {
      gsap.fromTo(grid.children, { '--rule': 0 }, {
        '--rule': 1, ease: 'none', stagger: 0.12,
        scrollTrigger: { trigger: grid, start: 'top 94%', end: 'top 50%', scrub: 0.6 },
      });
    }
    // Grids enter cell by cell: a short rise uncovered by a clip, once.
    for (const grid of gsap.utils.toArray('[data-stagger]')) {
      gsap.fromTo(grid.children, { y: 24, clipPath: clipBelow }, {
        y: 0, clipPath: clipShown, duration: 0.7, ease: 'power3.out', stagger: 0.08, clearProps: 'clipPath,transform',
        scrollTrigger: { trigger: grid, start: 'top 86%', once: true },
      });
    }
    // Portal preview: tilts flat and scales up while an edge sheen sweeps across it.
    for (const preview of gsap.utils.toArray('[data-tilt]')) {
      const scroll = { trigger: preview, start: 'top 95%', end: 'top 25%', scrub: 0.8 };
      gsap.fromTo(preview, { rotateX: 10, scale: 0.94, transformPerspective: 1200, transformOrigin: '50% 100%' }, { rotateX: 0, scale: 1, ease: 'none', scrollTrigger: scroll });
      const sheen = preview.querySelector('.sheen');
      if (sheen) gsap.fromTo(sheen, { xPercent: -140 }, { xPercent: 260, ease: 'none', scrollTrigger: { ...scroll } });
    }
  }

  /** Shared driver for a pinned stage: chapter copy wipes, rail, meter and the 3D progress event. */
  function scrubStage(gsap, section, options) {
    const items = gsap.utils.toArray(options.items, section);
    const rail = gsap.utils.toArray('[data-rail]', section);
    const fill = section.querySelector(options.fill);
    const value = section.querySelector(options.value);
    const slot = (1 - options.lead) / items.length;
    gsap.set(items, { clipPath: clipBelow, y: 36 });

    const timeline = gsap.timeline({
      defaults: { ease: 'power2.inOut' },
      scrollTrigger: { trigger: section, start: 'top top', end: 'bottom bottom', scrub: 1 },
    });
    timeline.to({}, { duration: 1 }, 0);   // the timeline spans exactly 0 → 1
    if (options.intro) timeline.to(options.intro, { clipPath: clipAbove, y: -48, duration: 0.06 }, 0.01);
    items.forEach((item, i) => {
      const start = options.lead + i * slot + (i === 0 ? 0.01 : 0.015);
      timeline.to(item, { clipPath: clipShown, y: 0, duration: 0.06, ease: 'power3.out' }, start);
      if (i < items.length - 1) timeline.to(item, { clipPath: clipAbove, y: -36, duration: 0.045, ease: 'power2.in' }, options.lead + (i + 1) * slot - 0.035);
    });

    let active = -1;
    const publish = () => {
      const progress = timeline.progress();
      window.aiitStageProgress[options.event] = progress;
      dispatchEvent(new CustomEvent(options.event, { detail: { progress } }));
      if (fill) fill.style.transform = 'scaleX(' + progress.toFixed(4) + ')';
      if (value) value.textContent = progress.toFixed(3);
      section.dataset.progress = progress.toFixed(3);
      options.onProgress?.(progress);
      const current = Math.min(items.length - 1, Math.max(0, Math.floor((progress - options.lead) / slot)));
      if (current !== active) {
        active = current;
        rail.forEach((item, i) => {
          item.classList.toggle('is-active', i === current);
          item.classList.toggle('is-done', i < current);
        });
      }
    };
    timeline.eventCallback('onUpdate', publish);
    publish();
    section.classList.add('is-scrubbed');
  }

  function pinnedStage(gsap, stage) {
    // HUD readouts mirror the model itself: the lid angle, the Wi-Fi reading the glass layer shows, hop 3.
    const hud = name => stage.querySelector('[data-hud="' + name + '"]');
    const lid = hud('lid'), rf = hud('rf'), hop = hud('hop');
    scrubStage(gsap, stage, {
      items: '[data-chapter]', intro: stage.querySelector('[data-stage-intro]'), lead: 0,
      fill: '[data-stage-fill]', value: '[data-stage-value]', event: 'aiit:stage',
      onProgress(p) {
        if (lid) lid.textContent = String(Math.round(108 * span(p, 0.02, 0.2)));
        if (rf) rf.textContent = String(Math.round(-90 + 36 * span(p, 0.27, 0.42)));
        if (hop) hop.textContent = String(Math.round(14 * span(p, 0.33, 0.48)));
      },
    });
  }

  function fleetStage(gsap, fleet) {
    const heading = fleet.querySelector('[data-wipe]');
    if (heading) gsap.set(heading, { clipPath: clipShown });
    scrubStage(gsap, fleet, {
      items: '[data-callout]', lead: 0.06,
      fill: '[data-fleet-fill]', value: '[data-fleet-value]', event: 'aiit:fleet',
    });
  }

  /* ---------------------------------------------------------------- workspace */
  const numberPattern = /^\d{1,7}$/;
  const counted = new WeakSet();
  const lastValues = new Map();

  /** Counts a whole-number metric up from its previous value. Unchanged values are left alone. */
  function countUp(gsap, element) {
    if (counted.has(element)) return;
    counted.add(element);
    const text = element.textContent.trim();
    if (!numberPattern.test(text)) return;
    const target = Number(text);
    const card = element.closest('.metric-card, .kpi');
    const key = (card?.querySelector('.metric-label, .kpi-label')?.textContent || '') + '|' + (element.dataset.testid || '');
    const from = lastValues.has(key) ? lastValues.get(key) : 0;
    lastValues.set(key, target);
    if (from === target) return;
    const state = { value: from };
    element.textContent = String(from);
    gsap.to(state, {
      value: target, duration: 0.5, ease: 'power3.out',
      onUpdate: () => { element.textContent = String(Math.round(state.value)); },
      onComplete: () => { element.textContent = String(target); },
    });
  }

  function workspace(gsap) {
    root.classList.add('gsap-live');
    const metricSelector = '.metric-card .metric-value, .kpi-value';
    const enterSelector = '.metric-card, .kpi, .ticket-row, .shortcut-tile, .activity-row, .tl-item, .catalog-item, .health-banner, .safe-fix-card, .ask-device-snapshot, .insight-card';
    const enter = elements => gsap.fromTo(elements, { y: 12, opacity: 0 }, { y: 0, opacity: 1, duration: 0.3, ease: 'power3.out', stagger: 0.035, clearProps: 'transform,opacity' });

    // Newly rendered cards, rows and readouts enter together, in one stagger per render.
    let batch = [];
    let queued = false;
    const flush = () => {
      queued = false;
      const items = batch.filter(el => el.isConnected && el.offsetParent !== null).slice(0, 24);
      batch = [];
      if (items.length) enter(items);
    };
    new MutationObserver(records => {
      if (reduced.matches) return;
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.matches(metricSelector)) countUp(gsap, node);
          node.querySelectorAll(metricSelector).forEach(el => countUp(gsap, el));
          if (node.closest('.ask-messages')) continue;   // Ask AIIT messages have their own reveal
          if (node.matches(enterSelector)) batch.push(node);
          else node.querySelectorAll(enterSelector).forEach(el => batch.push(el));
        }
      }
      if (batch.length && !queued) { queued = true; requestAnimationFrame(flush); }
    }).observe(document.body, { childList: true, subtree: true });

    // Drawers: the disclosed content unrolls from its summary.
    document.addEventListener('toggle', event => {
      const details = event.target;
      if (reduced.matches || !(details instanceof HTMLDetailsElement) || !details.open) return;
      if (details.classList.contains('nav-group')) return;
      const content = [...details.children].filter(child => child.tagName !== 'SUMMARY');
      if (!content.length) return;
      gsap.fromTo(content, { clipPath: clipAbove, y: -6 }, { clipPath: clipShown, y: 0, duration: 0.24, ease: 'power3.out', clearProps: 'clipPath,transform' });
    }, true);

    const order = name => [...document.querySelectorAll('#workspace-navigation .tab-btn')].findIndex(button => button.dataset.tab === name);
    let previous = 'dashboard';
    window.aiitMotion = {
      /** Called by portal.js whenever switchTab() shows a panel. */
      tab(name) {
        const panel = document.getElementById('tab-' + name);
        const direction = order(name) >= order(previous) ? 1 : -1;
        previous = name;
        if (!panel || reduced.matches) return;
        gsap.killTweensOf(panel);
        gsap.fromTo(panel, { x: 16 * direction, opacity: 0 }, { x: 0, opacity: 1, duration: 0.26, ease: 'power3.out', clearProps: 'transform,opacity' });
        const cards = panel.querySelectorAll(':scope > .card, :scope > div > .card, :scope .kpi, :scope .ticket-row');
        if (cards.length) {
          gsap.fromTo([...cards].slice(0, 16), { y: 14 }, { y: 0, duration: 0.32, ease: 'power3.out', stagger: 0.04, clearProps: 'transform' });
        }
      },
    };
  }

  ready(() => {
    const gsap = window.gsap;
    const ScrollTrigger = window.ScrollTrigger;
    const isPublic = document.body.classList.contains('public-page');
    if (!gsap || reduced.matches || (isPublic && !ScrollTrigger)) {
      root.classList.remove('has-motion');
      return;
    }
    try {
      if (isPublic) landing(gsap, ScrollTrigger);
      else workspace(gsap);
    } catch {
      root.classList.remove('has-motion');
    }
  });
})();
