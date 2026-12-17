import { buildPortfolio, watch } from './tools/build.js'

process.chdir(import.meta.dirname)

if (!process.argv.includes('--watch')) {
  await buildPortfolio()
} else {
  // Изменения во время сборки объединяем в один следующий запуск.
  let running = false
  let pending = false
  let timer
  async function rebuild() {
    pending = true
    if (running) return
    running = true
    while (pending) {
      pending = false
      try { await buildPortfolio() }
      catch (error) { console.error(error.message) }
    }
    running = false
  }
  watch(['src', 'public', 'index.html', 'vite.config.ts'], {
    ignoreInitial: true, awaitWriteFinish: { stabilityThreshold: 250 }
  }).on('ready', rebuild).on('all', () => {
    clearTimeout(timer)
    timer = setTimeout(rebuild, 120)
  }).on('error', console.error)
}
