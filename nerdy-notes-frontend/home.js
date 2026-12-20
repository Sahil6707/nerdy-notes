const $ = selector => document.querySelector(selector);
const cards = [...document.querySelectorAll('.subject')];
const filters = [...document.querySelectorAll('.filters button')];
const input = $('#searchInput');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let year = '';

function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

const ease = 'cubic-bezier(.19,.78,.23,1)';
const active = new Map();
const canMove = () => !reduced.matches && typeof Element.prototype.animate === 'function';

// Use individual transforms so a pointer hover can overlap a scroll reveal.
function play(node, frames, delay = 0, duration = 550) {
  if (!canMove()) return;
  active.get(node)?.cancel();
  let animation;
  try {
    animation = node.animate(frames, {duration, delay, easing:ease, fill:'backwards'});
  } catch {
    // Unsupported keyframes must never interrupt search or navigation.
    return;
  }
  active.set(node, animation);
  animation.oncancel = animation.onfinish = () => {
    if (active.get(node) === animation) active.delete(node);
  };
}

const seen = new WeakSet();
function enterCard(card, delay) {
  seen.add(card);
  play(card, [{translate:'0 25px', scale:'.97', opacity:.2}, {translate:'0 0', scale:'1', opacity:1}], delay);
  play(card.querySelector('.tile svg'), [{rotate:'-24deg', scale:'.65'}, {rotate:'5deg', scale:'1.1'}, {rotate:'0deg', scale:'1'}], delay + 55);
}

// Measure only during filtering, never on scroll. Capture the current visual
// position before cancelling in-flight moves so rapid typing stays continuous.
function positions() {
  return new Map(cards.filter(card => !card.hidden).map(card => [card, card.getBoundingClientRect()]));
}

function rearrange(before, previousBottom) {
  // Ease the adjacent content into place when a row disappears. Only move
  // visible neighbours, limiting travel when the entire grid collapses.
  const next = $('#links');
  const delta = previousBottom - $('#subjects-anchor').getBoundingClientRect().bottom;
  if (delta && next.getBoundingClientRect().top < innerHeight) {
    const distance = Math.min(80, Math.max(-32, delta));
    play(next, [{translate:'0 ' + distance + 'px'}, {translate:'0 0'}], 0, 390);
  }
  for (const card of cards) {
    active.get(card)?.cancel();
    active.delete(card);
  }
  const after = positions();
  let index = 0;
  for (const [card, rect] of after) {
    if (rect.top >= innerHeight || rect.bottom <= 0) continue;
    const from = before.get(card);
    if (!from || from.top > innerHeight || from.bottom < 0) {
      enterCard(card, index++ * 32);
    } else {
      seen.add(card);
      const x = from.left - rect.left, y = from.top - rect.top;
      if (Math.abs(x) + Math.abs(y) > 1) {
        play(card, [{translate:x + 'px ' + y + 'px'}, {translate:'0 0'}], 0, 360);
      }
    }
  }
  if (!after.size && before.size) play($('#reset'), [{translate:'0 9px'}, {translate:'0 0'}], 0, 300);
}

function filterSubjects(initial = false) {
  const before = initial || !canMove() ? null : positions();
  const previousBottom = before && $('#subjects-anchor').getBoundingClientRect().bottom;
  const query = input.value.trim().toLowerCase();
  let count = 0;
  for (const card of cards) {
    const title = card.querySelector('h3').textContent.toLowerCase();
    const matches = title.includes(query) || card.dataset.alias.split(' ').includes(query);
    card.hidden = Boolean((year && card.dataset.year !== year) || !matches);
    if (!card.hidden) count++;
  }
  for (const button of filters) button.setAttribute('aria-pressed', button.dataset.year === year);
  $('kbd').hidden = Boolean(input.value);
  $('form button').hidden = !input.value;
  $('#reset').hidden = Boolean(count);
  $('#status').textContent = count
    ? (query || year ? count + (count === 1 ? ' subject' : ' subjects') : '')
    : year && !cards.some(card => card.dataset.year === year)
      ? 'No subjects are listed for Year ' + year + ' yet.'
      : 'No matching subjects. Try another name or year.';
  if (before) rearrange(before, previousBottom);
}

filters.forEach(button => button.addEventListener('click', () => {
  year = button.dataset.year;
  filterSubjects();
}));
input.addEventListener('input', () => filterSubjects());
$('form').addEventListener('reset', event => {
  event.preventDefault();
  input.value = '';
  filterSubjects();
  input.focus();
});
$('#reset').onclick = () => {
  year = '';
  input.value = '';
  filterSubjects();
  filters[0].focus();
};
$('form').onsubmit = event => {
  event.preventDefault();
  input.blur();
  ($('#subjects a:not([hidden])') || $('#reset')).focus({preventScroll:true});
  $('#subjects-anchor').scrollIntoView();
};
$('#total').textContent = cards.length;
$('#resources').textContent = document.querySelectorAll('#links a').length;
filterSubjects(true);

const menu = $('#menu');
function toggleMenu(open) {
  menu.classList.toggle('open', open);
  $('#toggle').setAttribute('aria-expanded',open);
}
$('#toggle').onclick = () => {
  toggleMenu(!menu.classList.contains('open'));
  if (menu.classList.contains('open')) menu.querySelector('a').focus();
};
document.addEventListener('click', e => {
  if (!e.target.closest('#toggle')) toggleMenu(false);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && menu.classList.contains('open')) {
    toggleMenu(false);
    $('#toggle').focus();
  }
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && e.target !== input && !popup.open) {
    e.preventDefault();
    input.focus();
  }
});

const root = document.documentElement;
const theme = $('#themeToggle');
theme.setAttribute('aria-pressed', root.dataset.theme === 'dark');
theme.onclick = () => {
  document.body.classList.add('motion');
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  theme.setAttribute('aria-pressed', root.dataset.theme === 'dark');
  try { localStorage.setItem('theme',root.dataset.theme); } catch {}
};

// Match the existing login page's session keys. Authorization stays on the server.
const popup = $('#loginPopup');
const account = $('#account');
let user;
try { user = JSON.parse(read('user')); } catch {}
if (read('token') && user) {
  $('#welcome').textContent = user.name;
  $('#adminBtn').hidden = user.role !== 'admin';
  account.textContent = 'Log out';
  account.onclick = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    location.reload();
  };
} else {
  account.onclick = () => popup.showModal();
  $('.guest').onclick = $('.close').onclick = () => popup.close();
  popup.onclose = () => {
    try { localStorage.setItem('popupShown','true'); } catch {}
  };
}
// The number remains the accessible label while its visual digits count up.
const counters = new Map();
function countUp(node, delay) {
  const end = Number(node.textContent);
  const start = performance.now() + delay;
  node.setAttribute('aria-label', String(end));
  function tick(now) {
    const t = Math.min(1, Math.max(0, (now - start) / 900));
    node.textContent = Math.round(end * (1 - (1 - t) ** 2));
    if (t < 1) counters.set(node, {id:requestAnimationFrame(tick), end});
    else counters.delete(node);
  }
  tick(performance.now());
}

function enterSection(section) {
  const items = section.matches('h2') ? [section] :
    section.querySelectorAll('h2, .label, p, a, blockquote, #statsSection > div, small, .filters button');
  items.forEach((item, i) => {
    const delay = Math.min(i * (section.matches('footer,.heading') ? 45 : 75), 270);
    if (item.matches('h2')) {
      play(item, [{clipPath:'inset(-10% -5% 100%)', translate:'0 16px'},
                  {clipPath:'inset(-10% -5% -12%)', translate:'0 0'}], delay, 640);
    } else if (item.matches('blockquote')) {
      const side = item.previousElementSibling ? 1 : -1;
      play(item, [
        {translate:side * 12 + 'px 18px', rotate:side * 1.2 + 'deg', opacity:.15},
        {translate:'0 0', rotate:'0deg', opacity:1}
      ], delay, 620);
    } else if (item.matches('#prem-btn')) {
      play(item, [{scale:'.88', translate:'-18px 0'}, {scale:'1.035'}, {scale:'1', translate:'0 0'}], delay, 650);
    } else {
      play(item, [{translate:section.id === 'links' ? '-16px 0' : '0 18px', opacity:.15},
                  {translate:'0 0', opacity:1}], delay);
    }
    const number = item.querySelector('strong');
    if (number) countUp(number, delay);
  });
  if (section.id === 'premium-up') section.classList.add('arrived');
}

if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    let order = 0;
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      if (!canMove() || seen.has(target)) continue;
      if (target.matches('.subject')) {
        // On first paint let the heading lead the grid. Later rows react immediately.
        const lead = Math.max(0, 390 - performance.now());
        enterCard(target, lead + 48 * Math.min(order++, 5));
      }
      else enterSection(target);
    }
  });
  // The stats and quotes can be a full screen below their titles on phones.
  document.querySelectorAll(
    '.subject, .heading, #links, #about > div, #premium-up, .feedback > *, footer'
  ).forEach(node => observer.observe(node));
}
reduced.addEventListener?.('change', () => {
  if (!reduced.matches) return;
  for (const animation of active.values()) animation.cancel();
  active.clear();
  for (const [node, {id, end}] of counters) {
    cancelAnimationFrame(id);
    node.textContent = end;
  }
  counters.clear();
});
// Fetch public metadata on intent only. Never prefetch a PDF or its access ticket.
const directoryOrigin = ['nerdynotes.in','www.nerdynotes.in'].includes(location.hostname)
  ? 'https://nerdy-notes-backend.onrender.com' : location.origin;
if (!navigator.connection?.saveData) {
  for (const card of cards) {
    let timer;
    const prepare = () => {
      clearTimeout(timer);
      if (!card.dataset.directory) return;
      timer = setTimeout(() => {
        fetch(directoryOrigin+'/api/notes?subject='+encodeURIComponent(card.dataset.directory),
          {priority:'low'}).catch(()=>{});
      },120);
    };
    card.addEventListener('pointerenter',prepare);
    card.addEventListener('pointerleave',()=>clearTimeout(timer));
    card.addEventListener('focus',prepare);
    card.addEventListener('blur',()=>clearTimeout(timer));
  }
}
// Start the existing Render wake-up only on production.
if (['nerdynotes.in','www.nerdynotes.in'].includes(location.hostname)) fetch('https://nerdy-notes-backend.onrender.com/api/notes/hello').catch(() => {});

// Show progress only for slow navigation, never hold up the link.
for (const card of cards) {
  card.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || reduced.matches) return;
    const timer = setTimeout(() => card.classList.add('pending'), 240);
    const clear = () => {
      clearTimeout(timer);
      card.classList.remove('pending');
    };
    window.addEventListener('pagehide', clear, {once:true});
    setTimeout(clear, 5000);
  });
}
