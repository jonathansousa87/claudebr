import { spawn } from 'node:child_process'

import type { PlanProofRun } from './consensus-debate.js'

/**
 * Running the plan's own proof, which is the one grounded fact a debate has.
 *
 * Measured on this project three times: every plan that shipped a defect
 * carried a proof nobody executed, and twice that proof already passed with
 * nothing implemented. Seats cannot catch this by arguing — both sides believed
 * the premise, sincerely and at length — because the mistake is not in the
 * reasoning, it is in what the reasoning was never checked against.
 *
 * The exit code decides, and only the exit code.
 */

/** Long enough for a full test suite, short enough not to hang a debate. */
const DEFAULT_TIMEOUT_MS = 180_000
/** Enough output to argue from; the debate clamps it again on the way in. */
const DEFAULT_MAX_OUTPUT_CHARS = 4_000

export type PlanProofOptions = {
  cwd: string
  timeoutMs?: number
  maxOutputChars?: number
  signal?: AbortSignal
}

function clamp(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n… (saída truncada)`
}

export function executePlanProof(
  command: string,
  options: PlanProofOptions,
): Promise<PlanProofRun> {
  const trimmed = command.trim()
  if (!trimmed) {
    return Promise.resolve({ state: 'inconclusive', reason: 'o plano não nomeia um comando' })
  }
  if (options.signal?.aborted) {
    return Promise.resolve({ state: 'inconclusive', reason: 'o turno foi cancelado' })
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxOutputChars = options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS
  const childEnv = { ...process.env }
  delete childEnv.NODE_TEST_CONTEXT

  return new Promise(resolve => {
    // `shell: true` is what makes a written-down check runnable at all — pipes,
    // quotes and redirection are how people write them. It is also why this
    // never runs without the user having been shown the exact line first.
    const child = spawn(trimmed, {
      cwd: options.cwd,
      env: childEnv,
      shell: true,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let output = ''
    let settled = false
    const finish = (run: PlanProofRun): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      resolve(run)
    }
    const stop = (reason: string): void => {
      child.kill('SIGKILL')
      finish({ state: 'inconclusive', reason })
    }
    const timer = setTimeout(() => stop(`excedeu o tempo de ${timeoutMs} ms`), timeoutMs)
    const onAbort = (): void => stop('o turno foi cancelado')
    options.signal?.addEventListener('abort', onAbort, { once: true })

    const collect = (chunk: Buffer): void => {
      if (output.length <= maxOutputChars) output += chunk.toString('utf8')
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)

    child.on('error', error => {
      finish({ state: 'inconclusive', reason: `não foi possível executar: ${error.message}` })
    })
    child.on('close', code => {
      const text = clamp(output.trim(), maxOutputChars)
      // Killed by a signal reports no code, and guessing which side of the
      // question that lands on would be inventing evidence.
      if (code === null) {
        finish({ state: 'inconclusive', reason: 'o processo foi encerrado por um sinal' })
        return
      }
      if (code === 0) {
        finish({ state: 'passed', output: text })
        return
      }
      finish({ state: 'failed', exitCode: code, output: text })
    })
  })
}
