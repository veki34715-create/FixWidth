// Playwright serializes this whole function into the local page. No page text,
// attribute values or selector strings are evaluated as JavaScript.
export function measure() {
  const root = document.documentElement;
  const viewport = root.clientWidth;
  const documentWidth = (document.scrollingElement || root).scrollWidth;
  const overflow = Math.max(0, documentWidth - viewport);
  const rtl = getComputedStyle(root).direction === 'rtl';
  const culprits = [];
  const visible = [];
  const clipped = [];
  const controls = [];
  const elements = document.body ? document.body.querySelectorAll('*') : [];
  const limited = elements.length > 5000;
  const plainName = /^[a-zA-Z_][a-zA-Z0-9_-]{0,62}$/;
  const side = box => rtl ? -box.left : box.right - viewport;
  const unique = (el, s) => {
    const matches = document.querySelectorAll(s);
    return matches.length === 1 && matches[0] === el;
  };

  function selector(el) {
    // Limit the grammar so a class name can never add its own CSS rule.
    if (plainName.test(el.id) && unique(el, '#' + el.id)) return '#' + el.id;
    for (const name of el.classList) {
      if (plainName.test(name) && unique(el, '.' + name)) return '.' + name;
    }
    const parts = [];
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      if (!plainName.test(node.localName) || parts.length >= 12) return null;
      let index = 1;
      for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling) {
        if (prev.localName === node.localName) index++;
      }
      parts.unshift(node.localName + ':nth-of-type(' + index + ')');
    }
    const path = 'body > ' + parts.join(' > ');
    return unique(el, path) ? path : null;
  }

  function extendsParent(el, excess) {
    // A wide box may have dozens of equally wide descendants. Prefer the
    // outer edge that actually broke out. Ignore inner carousels and clips.
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).overflowX !== 'visible') return false;
      const limit = side(p.getBoundingClientRect());
      if (limit > 0 && excess <= limit + 0.5) return false;
    }
    return true;
  }

  function textExcess(el) {
    if (el.scrollWidth <= el.clientWidth) return 0;
    let excess = 0;
    const range = document.createRange();
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent.trim()) continue;
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) excess = Math.max(excess, side(rect));
    }
    return excess;
  }

  for (let i = 0; i < Math.min(elements.length, 5000); i++) {
    const el = elements[i];
    const rect = el.getBoundingClientRect();
    if (rect.height < 0.5 || rect.width < 0.5) continue;
    const style = getComputedStyle(el);
    if (style.visibility !== 'visible' || style.opacity === '0') continue;
    const key = i + ':' + el.localName;
    visible.push(key);
    // Compare the same nodes between trials, without retaining their text.
    if (el.matches('button,a[href],input,select,textarea,[role=button],[tabindex]')) {
      controls.push({
        key, width: rect.width, height: rect.height,
        left: Math.max(0, -rect.left), right: Math.max(0, rect.right - viewport),
      });
    }
    const clips = value => value === 'hidden' || value === 'clip';
    const x = clips(style.overflowX) ? el.scrollWidth - el.clientWidth : 0;
    const y = clips(style.overflowY) ? el.scrollHeight - el.clientHeight : 0;
    if (x > 1 || y > 1) clipped.push({ key, x, y });

    if (!overflow || culprits.length >= 12 || style.position === 'fixed') continue;
    const box = side(rect);
    const text = style.overflowX === 'visible' ? textExcess(el) : 0;
    const excess = Math.max(box, text);
    if (excess < 0.5 || !extendsParent(el, excess)) continue;

    const parent = el.parentElement;
    const parentStyle = getComputedStyle(parent);
    const isFlex = parent !== document.body && parentStyle.display.includes('flex') &&
      parentStyle.flexWrap === 'nowrap' && parentStyle.flexDirection.startsWith('row');
    const media = el.matches('img,video,canvas,svg');
    const kind = text > box + 0.5 ? 'text' : media ? 'media' : 'box';
    const target = selector(el);
    culprits.push({
      selector: target,
      kind,
      width: Math.round(rect.width),
      excess: Math.round(excess),
      parentWidth: parent.clientWidth,
      flexParent: isFlex ? selector(parent) : null,
      // Preserve source formatting: never suggest reflowing code or inputs.
      canWrap: !el.closest('pre,code,textarea,input') && !style.whiteSpace.startsWith('pre'),
      noWrap: style.whiteSpace === 'nowrap',
    });
  }
  culprits.sort((a, b) => b.excess - a.excess);
  return {
    observation: { documentWidth, overflow, culprits, limited },
    guard: { visible, controls, clipped },
  };
}

export function rejection(before, after) {
  if (before.observation.limited || after.observation.limited) {
    return 'The page exceeded the 5,000-element inspection limit. Try a smaller fixture.';
  }
  if (after.observation.overflow) return 'Page overflow remained. Check fixed and minimum widths on ancestors.';
  const a = before.guard;
  const b = after.guard;
  if (a.visible.length !== b.visible.length || a.visible.some((key, i) => key !== b.visible[i])) {
    return 'The set of visible elements changed. Check hidden controls or a dynamic layout.';
  }
  const clipped = new Map(a.clipped.map(item => [item.key, item]));
  if (b.clipped.some(({ key, x, y }) => {
    const old = clipped.get(key);
    return !old || x > old.x + 1 || y > old.y + 1;
  })) return 'A preview clipped more content. Check fixed heights and nested overflow rules.';
  // Do not trade horizontal overflow for a newly tiny button, or a button
  // pushed beyond the visible edge. This is a geometry check, not a UX audit.
  const usable = a.controls.length === b.controls.length && b.controls.every((now, i) => {
    const old = a.controls[i];
    return now.key === old.key && now.left <= old.left + 0.5 && now.right <= old.right + 0.5 &&
      now.width >= Math.min(24, old.width) - 0.5 &&
      now.height >= Math.min(24, old.height) - 0.5;
  });
  return usable ? null : 'A preview shrank or displaced a control. Check button and link spacing.';
}

// Fixed CSS vocabulary, at most six targets and four independent trials.
// No global resets, hiding content, arbitrary declarations or !important.
function targeted(selector) {
  if (typeof selector !== 'string' || selector.length > 1200) return false;
  if (/^[.#][a-zA-Z_][a-zA-Z0-9_-]{0,62}$/.test(selector)) return true;
  const [base, ...path] = selector.split(' > ');
  return base === 'body' && path.length > 0 && path.length <= 12 &&
    path.every(part => /^[a-zA-Z_][a-zA-Z0-9_-]{0,62}:nth-of-type\([1-9]\d*\)$/.test(part));
}

export function proposals(points) {
  const issues = points.flatMap(point => point.before.culprits);
  const css = new Set();
  for (let trial = 0; trial < 4; trial++) {
    const rules = new Map();
    function add(target, ...declarations) {
      if (!targeted(target)) return;
      if (!rules.has(target)) rules.set(target, new Set());
      for (const declaration of declarations) rules.get(target).add(declaration);
    }
    for (const issue of issues) {
      const { selector, kind, noWrap, canWrap, flexParent } = issue;
      if (!selector) continue;
      if (trial >= 2 && flexParent) {
        add(flexParent, 'flex-wrap: wrap');
        if (trial === 2) continue;
      }
      if (kind === 'text') {
        if (canWrap) {
          add(selector, 'overflow-wrap: anywhere');
          if (noWrap) add(selector, 'white-space: normal');
        }
      } else {
        add(selector, 'max-width: 100%');
        if (kind === 'media') add(selector, 'height: auto');
        if (trial > 0) add(selector, 'box-sizing: border-box', 'min-width: 0');
        if (trial === 3 && canWrap && kind === 'box') {
          add(selector, 'overflow-wrap: anywhere');
          if (noWrap) add(selector, 'white-space: normal');
        }
      }
    }
    if (rules.size > 0 && rules.size <= 6) {
      css.add([...rules].map(([target, declarations]) =>
        target + ' {\n  ' + [...declarations].join(';\n  ') + ';\n}'
      ).join('\n\n') + '\n');
    }
  }
  return [...css];
}
