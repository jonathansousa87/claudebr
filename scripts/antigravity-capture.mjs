#!/usr/bin/env node
// Diagnóstico local de capturas de sessão ACP_TURN_INCOMPLETE (opt-in).
//
//   node scripts/antigravity-capture.mjs list
//   node scripts/antigravity-capture.mjs test <captureId> [--command <bin>] [--report-path <arquivo>]
//
// `test` reutiliza o spike existente (spikes/antigravity-acp/resume-recovery.ts),
// sem duplicar cliente ACP, autenticação ou spawn do runtime.
import { spawn } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { resolve } from 'node:path'

const dir = resolve(process.env.ANTIGRAVITY_CAPTURE_DIR ?? 'docs/antigravity-incomplete-captures')
const spikeEntry = resolve('spikes/antigravity-acp/.dist/resume-recovery.js')

function usage() {
  process.stdout.write(`Uso:\n  node scripts/antigravity-capture.mjs list\n  node scripts/antigravity-capture.mjs test <captureId> [--command <bin>] [--report-path <arquivo>]\n`)
}

async function listCaptures() {
  let entries = []
  try {
    entries = (await readdir(dir)).filter(entry => entry.endsWith('.json')).sort()
  } catch {
    process.stdout.write(`nenhuma captura em ${dir}\n`)
    return
  }
  if (entries.length === 0) {
    process.stdout.write(`nenhuma captura em ${dir}\n`)
    return
  }
  const { readFileSync } = await import('node:fs')
  for (const entry of entries) {
    try {
      const capture = JSON.parse(readFileSync(resolve(dir, entry), 'utf8'))
      process.stdout.write(`${capture.captureId ?? entry}  sessionId=${capture.sessionId}  pid=${capture.pid}  model=${capture.modelId}  childAlive=${capture.childAlive}  subclass=${capture.failureSubclass}  ${capture.timestamp}\n`)
    } catch {
      process.stdout.write(`${entry}  (inválida/ilegível)\n`)
    }
  }
}

async function testCapture(args) {
  const captureId = args[0]
  if (!captureId) {
    usage()
    process.exitCode = 1
    return
  }
  const file = captureId.endsWith('.json') ? resolve(captureId) : resolve(dir, `${captureId}.json`)
  const rest = args.slice(1)
  const commandIndex = rest.indexOf('--command')
  const reportIndex = rest.indexOf('--report-path')
  const spikeArgs = ['--capture', file]
  if (commandIndex !== -1 && rest[commandIndex + 1]) spikeArgs.push('--command', rest[commandIndex + 1])
  if (reportIndex !== -1 && rest[reportIndex + 1]) spikeArgs.push('--report-path', rest[reportIndex + 1])
  process.stdout.write(`testando captura ${file} via spike ${spikeEntry}\n`)
  const child = spawn(process.execPath, [spikeEntry, ...spikeArgs], { stdio: 'inherit' })
  child.on('close', code => {
    process.exitCode = code ?? 1
  })
}

const [commandName, ...rest] = process.argv.slice(2)
if (commandName === 'list') await listCaptures()
else if (commandName === 'test') await testCapture(rest)
else {
  usage()
  process.exitCode = commandName === undefined ? 0 : 1
}
