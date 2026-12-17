import { chromium } from 'playwright'
import { AxeBuilder } from '@axe-core/playwright'
import { preview } from 'vite'
import { mkdir, writeFile, access } from 'node:fs/promises'
import { resolve, join, dirname } from 'node:path'
import { inspectPage } from './dom.js'

async function openBrowser() {
  for (const channel of ['chrome', 'msedge', undefined]) {
    try { return await chromium.launch({ channel }) }
    catch (error) { if (!channel) throw error }
  }
}

function accessibility(result, matches, title) {
  const issues = result.violations.filter(rule => matches(rule.id))
  const manual = result.incomplete.filter(rule => matches(rule.id))
  const passed = result.passes.filter(rule => matches(rule.id))
  const status = issues.length ? 'Проверить' : manual.length ? 'Вручную' : passed.length ? 'OK' : 'Нет данных'
  const lines = ['Доступность | ' + status + ' | ' + title]
  for (const rule of [...issues, ...manual]) {
    const kind = manual.includes(rule) ? 'Требуется ручная проверка' : 'Нарушение'
    if (!rule.nodes.length) {
      lines.push('  Проверку ' + rule.id + ' не удалось завершить автоматически.')
      continue
    }
    lines.push('  ' + kind + ' — ' + rule.id + ' (' + rule.nodes.length + ')')
    if (manual.includes(rule) && rule.id === 'color-contrast') {
      const reasons = new Map()
      for (const node of rule.nodes) {
        const description = node.failureSummary || ''
        const label = description.includes('gradient') ? 'Градиентный фон'
          : description.includes('image node') ? 'Изображение'
          : description.includes('overlapped') ? 'Перекрытие элементов'
          : description.includes('too short') ? 'Короткая подпись'
          : 'Сложный фон'
        reasons.set(label, (reasons.get(label) || 0) + 1)
      }
      for (const [label, count] of reasons) lines.push('  ' + label + ' — ' + count)
      continue
    }
    for (const node of rule.nodes) {
      lines.push('  ' + node.target.join(' ') + ' — ' + node.failureSummary?.replace(/\s+/g, ' '))
    }
  }
  return lines
}

export async function audit(target, reportPath = 'reports/audit.txt') {
  let server, browser
  try {
    let url = target
    if (!/^https?:\/\//i.test(target)) {
      const root = resolve(target)
      await access(join(root, 'index.html'))
      // Локальную папку раздаём по HTTP только на этом компьютере.
      server = await preview({
        root: dirname(root), configFile: false, envDir: false, publicDir: false, appType: 'mpa',
        build: { outDir: root }, preview: { host: '127.0.0.1', port: 4173 }
      })
      url = server.resolvedUrls.local[0]
    }
    browser = await openBrowser()
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const requests = []
    const finished = new Set()
    page.on('requestfinished', request => finished.add(request))
    const errors = []
    page.on('request', request => requests.push(request))
    page.on('response', response => {
      if (response.status() >= 400) errors.push(response.status() + ' ' + response.url())
    })
    page.on('requestfailed', request => {
      if (request.failure()?.errorText !== 'net::ERR_ABORTED') {
        errors.push(request.failure()?.errorText + ' ' + request.url())
      }
    })
    page.on('pageerror', error => errors.push(error.message))
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 })
    if (!response?.ok()) throw Error('HTTP ' + response?.status() + ' — ' + target)
    await page.waitForLoadState('load', { timeout: 15000 }).catch(() => {})
    await page.waitForTimeout(1200)
    await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 5000 }).catch(() => {})
    // Фиксируем начальную загрузку до внедрения кода axe и без прокрутки.
    const snapshot = requests.slice()
    const sizes = await Promise.all(snapshot.map(async request => {
      const size = finished.has(request) ? await request.sizes().catch(() => null) : null
      return [size?.responseBodySize ?? null, request.url().replace(url, './')]
    }))
    const checks = await page.evaluate(inspectPage)
    // Останавливаем движение после измерения загрузки, чтобы проверить статичный кадр.
    await page.evaluate(() => {
      for (const video of document.querySelectorAll('video')) video.pause()
      for (const animation of document.getAnimations()) animation.pause()
    })
    const result = await new AxeBuilder({ page }).withRules([
      'aria-allowed-attr', 'aria-allowed-role', 'aria-hidden-focus',
      'aria-prohibited-attr', 'aria-required-attr', 'aria-required-children',
      'aria-required-parent', 'aria-roles', 'aria-valid-attr', 'aria-valid-attr-value',
      'html-has-lang', 'html-lang-valid', 'color-contrast'
    ]).analyze()
    const measured = sizes.filter(([bytes]) => bytes !== null)
    const bytes = measured.reduce((sum, [size]) => sum + size, 0)
    const lines = [
      'Аудит — ' + target,
      ...checks,
      ...accessibility(result, id => id.startsWith('aria-'), 'ARIA'),
      ...accessibility(result, id => id === 'color-contrast', 'Контраст текста'),
      ...accessibility(result, id => ['html-has-lang', 'html-lang-valid'].includes(id), 'Язык документа'),
      'Ошибки HTTP и JavaScript | ' + (errors.join(', ') || 'Нет'),
      '', 'Производительность | начальная загрузка, 1440 × 900, без прокрутки',
      'Запросов: ' + sizes.length + '. Измерено: ' + measured.length + '. Получено байт без заголовков: ' + bytes,
      'Байты ответа | Ресурс',
      ...sizes.sort((a,b) => b[0] - a[0]).map(([size, name]) =>
        (size ?? 'нет данных') + ' | ' + name + (size > 1024 * 1024 ? ' (больше 1 МиБ)' : ''))
    ]
    const text = lines.join('\n') + '\n'
    await mkdir(dirname(reportPath), { recursive: true })
    await writeFile(reportPath, text)
    console.log(text)
    return text
  } finally {
    await browser?.close()
    await server?.close()
  }
}
