const styles = `
* { box-sizing: border-box }
:root { --ink:#143937; --lime:#c9ef9a; --muted:#49645f; --paper:#f6f5ee;
  --line:#d3dcd4; --warm:#9f390c; --pale:#fce5d2; --mono:ui-monospace,Consolas,monospace }
body { margin:0; color:var(--ink); background:var(--paper); font:16px/1.5 system-ui,sans-serif }
main { width:min(1090px,93%); margin:auto; padding-bottom:40px }
a { color:inherit; text-underline-offset:4px }
a:hover { text-decoration-thickness:2px }
a:focus-visible { outline:3px solid #287bd3; outline-offset:3px }
header, footer, .row { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px }
header, footer { padding:22px 0 }
header strong { font-size:23px; letter-spacing:-1px }
.logo { display:inline-block; padding:0 6px; margin-right:7px; color:var(--ink); background:var(--lime);
  font:700 19px/1.45 var(--mono); border:2px solid; border-top:none; border-bottom:none }
header a, footer, .muted { color:var(--muted); font-size:14px }
code, pre, .label, nav { font-family:var(--mono) }
.label { font-size:12px; text-transform:uppercase; font-weight:700; letter-spacing:1.2px }
h1,h2,p,pre,figure,ul { margin:0 }
h1 { font-size:clamp(34px,4.5vw,60px); line-height:1.02; letter-spacing:-.055em; margin:12px 0 }
h2 { font-size:28px; letter-spacing:-1px }
.hero { background:var(--ink); color:#fff; padding:clamp(22px,3vw,40px); border-radius:20px }
.hero .label { color:var(--lime) }
.hero p { max-width:67ch; color:#e4eee7 }
nav { display:grid; grid-template-columns:repeat(auto-fit,minmax(104px,1fr)); gap:8px; margin-top:26px }
nav a { display:grid; padding:12px; color:var(--ink); background:#e9eee6; border-radius:10px; text-decoration:none }
nav a:hover { box-shadow:inset 0 0 0 3px var(--lime) }
nav small { font-size:12px }
nav .bad, .warn { color:var(--warm); background:var(--pale) }
nav b { font-size:20px; letter-spacing:-.8px }
.panel, .width, .warn { margin-top:18px; border-radius:16px; padding:clamp(16px,2.4vw,27px) }
.panel, .width { background:#fff; border:1px solid var(--line) }
.panel h2 { font-size:22px }
pre { margin-top:15px; padding:20px; background:#edf2ed; border-left:4px solid #699b5a;
  color:#183e31; font-size:15px; white-space:pre-wrap; overflow-wrap:anywhere; tab-size:2 }
.panel p { margin-top:12px }
code { overflow-wrap:anywhere }
.width { scroll-margin-top:12px }
.width:target { border-color:#587365 }
ul { padding:0; list-style:none }
li, .manual { margin-top:12px; padding-top:12px; border-top:1px solid var(--line) }
li code { font-weight:600 }
.pill { border-radius:8px; padding:5px 10px; font-size:14px; font-weight:600; background:#e5f4de }
.pill.bad { color:var(--warm); background:var(--pale) }
.shots { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr)); gap:18px; margin-top:20px }
figure { margin:0; min-width:0 }
figcaption { margin-bottom:8px; align-items:baseline }
.shots a { display:block; padding:12px; background:#e7ebe4; border-radius:12px }
img { display:block; max-width:100%; height:auto; margin:auto; border-radius:5px; box-shadow:0 2px 6px #14393716 }
footer { border-top:1px solid var(--line); margin-top:20px }
@media print { .width,.panel { break-inside:avoid } img { max-height:70vh; object-fit:contain } }
`;

function escape(value) {
  return String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}

function shot(file, label, width, overflow) {
  const size = overflow ? '+' + overflow + ' px overflow' : 'Fits';
  return `<figure>
    <figcaption class="row"><strong>${label}</strong>
      <span class="pill ${overflow ? 'bad' : ''}">${size}</span>
    </figcaption>
    <a href="${file}" title="Open full-size PNG">
      <img src="${file}" alt="${label}, ${width} px: ${size}" loading="lazy">
    </a>
  </figure>`;
}

function section({ width, before, after, beforeImage, afterImage }) {
  const diagnostics = before.culprits.map(issue => {
    const hint = issue.kind === 'text' ? 'Text extends past its box'
      : issue.kind === 'media' ? 'Media exceeds the viewport'
      : issue.flexParent ? 'Item in a single-line flex row' : 'Box exceeds the viewport';
    return `<li class="row"><code>${escape(issue.selector ?? 'No unique selector')}</code>
      <span class="muted">${hint} · ${issue.width} px wide · +${issue.excess} px</span></li>`;
  }).join('');
  return `<section class="width" id="w${width}">
    <div class="row"><h2>${width} px</h2><span class="muted">Original document: ${before.documentWidth} px</span></div>
    ${diagnostics ? '<ul>' + diagnostics + '</ul>' : before.overflow
      ? '<p class="manual">No clear element. Check generated content, transforms and the document root.</p>' : ''}
    ${before.limited ? '<p class="manual">More than 5,000 elements. Inspection was limited; no patch exported.</p>' : ''}
    <div class="shots">
      ${shot(beforeImage, 'Original', width, before.overflow)}
      ${after ? shot(afterImage, 'CSS preview', width, after.overflow) : ''}
    </div>
  </section>`;
}

export function render(report) {
  const { results, status, css, blockedRequests } = report;
  const count = results.filter(r => r.before.overflow).length;
  const headline = count === 0 ? 'No sideways scroll.'
    : count === 1 ? 'One width overflows.' : count + ' widths overflow.';
  const verdict = {
    pass: 'The page fits at every sampled width. Check the images for clipped text and overlapping controls.',
    fixed: 'The CSS preview fits ' + (results.length === 1 ? 'at the tested width' : 'at all ' + results.length + ' tested widths') + '. Your app is unchanged.',
    unresolved: 'No CSS change passed every check. Review the likely causes below; no patch was exported.',
  }[status];
  const nav = results.map(({ width, before }) => `<a class="${before.overflow ? 'bad' : ''}" href="#w${width}">
    <b>${width} px</b><small>${before.overflow ? '+' + before.overflow + ' px' : 'Fits'}</small></a>`).join('');
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>FixWidth · ${headline}</title><style>${styles}</style></head>
<body><main id="top">
<header><strong><span class="logo" aria-hidden="true">↔</span>FixWidth</strong><a href="report.json">View JSON</a></header>
<section class="hero"><span class="label">Horizontal overflow · Local report</span>
<h1>${headline}</h1><p>${verdict}</p>
<nav aria-label="Original overflow by viewport">${nav}</nav></section>
${blockedRequests ? `<p class="warn"><strong>Blocked requests: ${blockedRequests}.</strong> Assets or data may be missing. Compare these screenshots with your usual browser.</p>` : ''}
${report.notes.length ? `<section class="panel"><h2>Why no patch?</h2>
<ul>${report.notes.map(note => '<li>' + escape(note) + '</li>').join('')}</ul></section>` : ''}
${css ? `<section class="panel"><div class="row"><h2>Suggested CSS</h2><a href="fix.css" download>Save fix.css</a></div>
<pre><code>${escape(css.trim())}</code></pre>
<p class="muted">Review these selectors in your own styles. Check wrapping, focus and menus before applying the change.</p></section>` : ''}
<section class="panel"><code>${escape(report.url)}</code>
<p class="muted">Chromium ${escape(report.chromium)} · ${report.height} px viewport height · Open any image for the original PNG.
Screenshots show the first viewport; the overflow measurement covers the full document.</p></section>
${results.map(section).join('')}
<footer><span>FixWidth · Keep reports private if the page includes personal data.</span><a href="#top">Back to top ↑</a></footer>
</main></body></html>`;
}
