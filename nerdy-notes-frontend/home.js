const $ = selector => document.querySelector(selector);
const cards = [...document.querySelectorAll('.subject')];
const filters = [...document.querySelectorAll('.filters button')];
const input = $('#searchInput');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let year = '';

function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function reveal(element, delay = 0) {
  if (reduced.matches || !element.animate) return;
  element.animate([{opacity:.45, translate:'0 10px'}, {opacity:1, translate:'0 0'}],
    {duration:350, delay, easing:'ease-out', fill:'backwards'});
}

function filterSubjects() {
  const query = input.value.trim().toLowerCase();
  let count = 0;
  for (const card of cards) {
    const title = card.querySelector('h3').textContent.toLowerCase();
    const matches = title.includes(query) || card.dataset.alias.split(' ').includes(query);
    card.hidden = Boolean((year && card.dataset.year !== year) || !matches);
    if (!card.hidden) {
      reveal(card, Math.min(count, 5) * 28);
      count++;
    }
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
}

filters.forEach(button => button.addEventListener('click', () => {
  year = button.dataset.year;
  filterSubjects();
}));
input.addEventListener('input', filterSubjects);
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
filterSubjects();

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
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      reveal(entry.target);
      observer.unobserve(entry.target);
    }
  });
  document.querySelectorAll('.reveal').forEach(section => observer.observe(section));
}
// Keep the original Render warm-up independent of directory availability.
fetch('https://nerdy-notes-backend.onrender.com/api/notes/hello').catch(() => {});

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
