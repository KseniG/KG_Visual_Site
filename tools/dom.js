// Playwright запускает эту функцию в браузере после загрузки React.
export function inspectPage() {
  const all = selector => [...document.querySelectorAll(selector)]
  const checks = []
  function check(group, name, ok, detail) {
    checks.push([group, ok ? 'OK' : 'Проверить', name, detail].join(' | '))
  }
  const seo = (name, value) => check('SEO', name, !!value, value || 'отсутствует или пусто')
  const meta = selector => document.querySelector(selector)?.content.trim()
  seo('title', document.title.trim())
  seo('description', meta('meta[name="description"]'))
  const headings = all('h1,h2,h3,h4,h5,h6')
  const main = all('h1')
  check('SEO', 'H1', main.length === 1 && !!main[0].textContent.trim(),
    'Найдено ' + main.length + ' — ' + main.map(h => h.textContent.trim()).join(', '))
  for (const tag of ['title', 'description', 'image', 'url', 'type']) {
    seo('og:' + tag, meta('meta[property="og:' + tag + '"]'))
  }
  seo('canonical', document.querySelector('link[rel~="canonical"]')?.getAttribute('href')?.trim())
  const images = all('img')
  const missing = images.filter(img => !img.hasAttribute('alt'))
  const decorative = images.filter(img => img.getAttribute('alt') === '')
  check('SEO', 'alt', !missing.length, 'Изображений ' + images.length +
    ', с пустым alt ' + decorative.length + ', без атрибута ' + missing.length + ' ' +
    missing.map(img => img.getAttribute('src')).join(', '))

  const lang = document.documentElement.lang.trim()
  check('Доступность', 'lang', !!lang, lang || 'не указан')
  const jumps = []
  let previous = 0
  for (const heading of headings) {
    const level = Number(heading.tagName[1])
    if (level > previous + 1) jumps.push('H' + level + ' ' + heading.textContent.trim().slice(0, 60))
    previous = level
  }
  check('Доступность', 'Порядок заголовков', !jumps.length, jumps.join(', ') || 'Пропусков уровней нет')
  const links = all('a[href],area[href]')
  const unsafe = links.filter(a => a.target.toLowerCase() === '_blank' &&
    !a.rel.toLowerCase().split(/\s+/).includes('noopener'))
  check('Безопасность', 'target="_blank" без явного noopener', !unsafe.length,
    unsafe.map(a => a.href).join(', ') || 'Нет')
  const http = all('[href],[src],[action]').flatMap(el =>
    ['href','src','action'].map(key => el.getAttribute(key)).filter(url => /^\s*http:\/\//i.test(url)))
  check('Безопасность', 'HTTP-ссылки', !http.length, [...new Set(http)].join(', ') || 'Нет')
  return checks
}
