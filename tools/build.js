export { watch } from 'chokidar'
import { build } from 'vite'
import { transform } from 'esbuild'
import { minify } from 'html-minifier-terser'
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { extname, dirname, join, relative, sep } from 'node:path'
import { readFile, readdir, mkdir, writeFile, rm } from 'node:fs/promises'

// Хэш зависит от итоговых байтов. Изменился файл — изменится его адрес.
function hashed(name, data) {
  const ext = extname(name)
  const hash = createHash('sha256').update(data).digest('hex').slice(0, 12)
  return name.slice(0, name.length - ext.length) + '.' + hash + ext
}

async function compress(name, data) {
  const ext = extname(name).toLowerCase()
  if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) return data
  const image = sharp(data)
  if ((await image.metadata()).pages > 1) return data
  image.rotate()
  if (ext === '.png') image.png({ compressionLevel: 9 })
  else if (ext === '.webp') image.webp({ quality: 85, effort: 5 })
  else image.jpeg({ quality: 87, mozjpeg: true })
  const smaller = await image.toBuffer()
  return smaller.length < data.length ? smaller : data
}

function report(rows) {
  const total = key => rows.reduce((sum, row) => sum + row[key], 0)
  const lines = ['Файл\tДо, байт\tПосле, байт\tЭкономия, %\tФайл в dist']
  for (const row of [...rows, { name: 'ИТОГО', before: total('before'), after: total('after'), output: '' }]) {
    const { name, before, after, output } = row
    const saved = before ? (100 * (before - after) / before).toFixed(2) : '0.00'
    lines.push([name, before, after, saved, output].join('\t'))
  }
  return lines.join('\n') + '\n'
}

export async function buildPortfolio() {
  // Vite превращает TSX в JS и собирает стили Tailwind.
  // Минификацию отключаем, чтобы замерить исходный вес каждого бандла.
  const result = await build({
    logLevel: 'error', base: '/', publicDir: false,
    build: {
      write: false, minify: false, cssMinify: false, assetsInlineLimit: 0,
      cssCodeSplit: false,
      rolldownOptions: { output: { codeSplitting: false, entryFileNames: 'assets/index.js' } }
    }
  })
  const files = [result].flat().flatMap(item => item.output)
  const rows = []
  const replacements = new Map()
  const output = new Map()

  function add(name, original, processed, dest = name) {
    if (dest !== name) replacements.set(name, dest)
    rows.push({ name, before: Buffer.byteLength(original), after: Buffer.byteLength(processed), output: dest })
    output.set(dest, processed)
  }

  // Картинки встречаются и в HTML, и в данных React внутри JS.
  function rewrite(text) {
    for (const [from, to] of replacements) text = text.replaceAll(from, to)
    return text
  }

  const media = await readdir('public', { recursive: true, withFileTypes: true })
  for (const entry of media.filter(item => item.isFile())) {
    const path = join(entry.parentPath, entry.name)
    const name = relative('public', path).split(sep).join('/')
    const original = await readFile(path)
    const data = await compress(name, original)
    const rename = /^(img|video)\//.test(name)
    add(name, original, data, rename ? hashed(name, data) : name)
  }

  // Остальные ресурсы, включая шрифты, Vite уже снабдил хэшами.
  for (const file of files) {
    const name = file.fileName
    if (name.endsWith('.html')) continue
    const original = file.type === 'chunk' ? file.code : file.source
    if (/\.(js|css)$/.test(name)) {
      const loader = extname(name).slice(1)
      const { code } = await transform(rewrite(original.toString()), {
        loader, minify: true, target: 'es2022', charset: 'utf8',
        ...(loader === 'js' ? { format: 'esm' } : {})
      })
      const dest = hashed(name.replace(/-[\w-]{8}\.css$/, '.css'), code)
      add(name, original, code, dest)
    } else add(name, original, original)
  }
  const html = files.find(item => item.fileName === 'index.html').source.toString()
  const page = await minify(rewrite(html), {
    collapseWhitespace: true, removeComments: true, removeRedundantAttributes: true,
    minifyCSS: true, minifyJS: true
  })
  add('index.html', html, page)

  // Перезаписываем только папку результата после успешной обработки.
  await rm('dist', { recursive: true, force: true })
  for (const [name, data] of output) {
    const path = join('dist', name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, data)
  }
  const table = report(rows.sort((a, b) => a.name.localeCompare(b.name)))
  await mkdir('reports', { recursive: true })
  await writeFile('reports/build.tsv', '\uFEFF' + table)
  console.log(table)
  console.log('Готово: dist/ и reports/build.tsv')
}
