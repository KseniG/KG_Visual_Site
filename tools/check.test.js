import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { audit } from './audit.js'

test('Таблица содержит все файлы dist и фактические размеры', async () => {
  const report = await readFile('reports/build.tsv', 'utf8')
  const rows = report.trimEnd().split('\n').slice(1)
  const total = rows.pop().split('\t')
  const files = await readdir('dist', { recursive: true, withFileTypes: true })
  assert.equal(rows.length, files.filter(f => f.isFile()).length)
  let sum = 0
  const html = await readFile('dist/index.html', 'utf8')
  const js = await readFile('dist/' + html.match(/src="\/([^"]+\.js)"/)[1], 'utf8')
  for (const row of rows) {
    const [name, before, after, , path] = row.split('\t')
    const data = await readFile('dist/' + path)
    assert.equal(data.length, Number(after), name)
    sum += data.length
    if (path !== name) {
      assert.ok(path.includes(createHash('sha256').update(data).digest('hex').slice(0,12)), path)
      assert.ok(!(html + js).includes(name), 'Старая ссылка ' + name)
    }
    if (/\.(js|css|html)$/.test(path)) {
      assert.ok(+after < +before, name)
      assert.ok(html.includes(path) || path === 'index.html', path)
    }
  }
  assert.equal(sum, Number(total[2]))
  assert.match(html, /img\/kg-logo\.\w+\.svg/)
  assert.match(js, /img\/site-me\.\w+\.webp/)
  assert.match(js, /video\/fintech\.\w+\.mp4/)
})

test('React отрисовал портфолио без ошибок загрузки', async () => {
  const report = await readFile('reports/audit.txt', 'utf8')
  assert.match(report, /H1 .*Визуальные решения/)
  assert.match(report, /Ошибки HTTP и JavaScript \| Нет/)
})

test('Аудит URL выявляет ошибки тестовой страницы', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kg-test-'))
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end('<h1>Test</h1><h3>Jump</h3><img><a href="http://example.org" target="_blank">Link</a><button aria-bad="x" style="color:#eee;background:white">Test</button>')
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  try {
    const report = await audit('http://127.0.0.1:' + server.address().port, join(dir, 'audit.txt'))
    for (const rule of ['title','description','alt','lang','Порядок заголовков','target=','HTTP-ссылки','ARIA','Контраст']) {
      assert.ok(report.includes('Проверить | ' + rule), rule)
    }
  } finally {
    server.close()
    await rm(dir, { recursive: true })
  }
})
