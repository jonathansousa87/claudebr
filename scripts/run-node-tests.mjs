import { readdir } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { join } from 'node:path'

const testDirectory = '.test-dist'

async function collectTestFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...await collectTestFiles(path))
    else if (entry.name.endsWith('.test.js')) files.push(path)
  }
  return files
}

const testFiles = (await collectTestFiles(testDirectory)).sort()

for (const file of testFiles) {
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--test', file], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk.toString() })
    child.stderr.on('data', chunk => { output += chunk.toString() })
    child.on('error', reject)
    child.on('close', (code, signal) => resolve({ code, signal, output }))
  })

  if (result.code !== 0 || result.signal !== null) {
    process.stdout.write(`${file.slice(`${testDirectory}/`.length)} failed\n`)
    process.stderr.write(result.output)
    process.exit(result.code ?? 1)
  }
  process.stdout.write(`${file.slice(`${testDirectory}/`.length)} ok\n`)
}
