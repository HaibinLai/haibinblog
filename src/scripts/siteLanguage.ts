const root = document.documentElement;
const header = document.querySelector<HTMLElement>('.site-header');
const controls = document.querySelectorAll<HTMLButtonElement>('[data-site-language]');
const key = 'haibin-language';

function remember(language: string) {
  try { localStorage.setItem(key, language); } catch { /* The current page still switches. */ }
}

function applyLanguage(language: string) {
  const english = language === 'en';
  root.dataset.siteLang = language;
  if (!root.dataset.contentLang) root.lang = language;
  if (header) header.lang = language;
  controls.forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.siteLanguage === language));
  });

  // Each translated text node has its other version in a data attribute.
  // Remember the original before the first switch, including after history navigation.
  document.querySelectorAll<HTMLElement>('[data-zh], [data-en]').forEach((node) => {
    node.dataset.zh ??= node.textContent ?? '';
    node.dataset.en ??= node.textContent ?? '';
    node.textContent = english ? node.dataset.en : node.dataset.zh;
  });
  document.querySelectorAll<HTMLInputElement>('[data-zh-placeholder]').forEach((input) => {
    input.dataset.enPlaceholder ??= input.placeholder;
    input.placeholder = english ? input.dataset.enPlaceholder : input.dataset.zhPlaceholder!;
  });
  document.querySelectorAll<HTMLAnchorElement>('a[data-en-href]').forEach((link) => {
    link.dataset.zhHref ??= link.getAttribute('href')!;
    link.href = english ? link.dataset.enHref! : link.dataset.zhHref;
    const secondary = link.classList.contains('alternate-title');
    link.hreflang = secondary ? (english ? 'zh-CN' : 'en') : language;
    if (secondary) {
      link.dataset.readingLanguage = link.hreflang;
      link.lang = link.hreflang;
    }
  });
  const full = new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const short = new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  document.querySelectorAll<HTMLTimeElement>('time[data-local-date]').forEach((time) => {
    const format = time.dataset.localDate === 'short' ? short : full;
    time.textContent = format.format(new Date(time.dateTime));
  });
  document.dispatchEvent(new CustomEvent('site-language-change', { detail: language }));
}

controls.forEach((button) => {
  button.addEventListener('click', () => {
    const language = button.dataset.siteLanguage!;
    remember(language);
    // Only an explicit switch may navigate away from a shared article URL.
    const target = document.querySelector<HTMLAnchorElement>(`.language-switcher a[hreflang="${language}"]`);
    if (target) location.assign(target.href);
    else applyLanguage(language);
  });
});
document.querySelectorAll<HTMLAnchorElement>('a[data-reading-language]').forEach((link) => {
  link.addEventListener('click', (event) => {
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      remember(link.dataset.readingLanguage!);
    }
  });
});

function syncPreference() {
  if (root.dataset.paired) return;
  try {
    const language = localStorage.getItem(key);
    if ((language === 'zh-CN' || language === 'en') && language !== root.dataset.siteLang) applyLanguage(language);
  } catch { /* Local storage may be disabled. */ }
}

window.addEventListener('pageshow', syncPreference);
window.addEventListener('storage', (event) => { if (event.key === key) syncPreference(); });
applyLanguage(root.dataset.siteLang!);
