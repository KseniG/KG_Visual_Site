import { audit } from './tools/audit.js'

const target = process.argv[2]
if (!target) {
  console.error('Укажи папку или URL. Пример: node audit.js dist')
  process.exitCode = 1
} else {
  try {
    await audit(target)
  } catch (error) {
    console.error('Аудит не завершён.', error.message)
    process.exitCode = 1
  }
}
