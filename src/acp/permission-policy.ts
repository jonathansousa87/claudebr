/** Small, provider-neutral safety policy shared by adapters. */

import { basename, isAbsolute } from 'node:path'

const MAX_COMMAND_LENGTH = 4_000
const SHELL_CONTROL = /[;&|<>`$(){}\[\]\n\r\0]/

type CommandArguments = string[] | undefined

function commandArguments(value: string | string[] | null, rejectShellControl = true): CommandArguments {
  if (value === null) return undefined
  if (Array.isArray(value)) {
    if (!value.length || value.some(argument =>
      !argument.trim() || argument.length > MAX_COMMAND_LENGTH || (rejectShellControl && SHELL_CONTROL.test(argument)))) {
      return undefined
    }
    return value
  }
  if (!value.trim() || value.length > MAX_COMMAND_LENGTH || (rejectShellControl && SHELL_CONTROL.test(value))) return undefined

  const args: string[] = []
  let current = ''
  let quote: '"' | "'" | undefined
  const push = (): void => {
    if (!current) return
    args.push(current)
    current = ''
  }
  for (const character of value.trim()) {
    if (quote) {
      if (character === quote) quote = undefined
      else current += character
    } else if (character === '"' || character === "'") {
      quote = character
    } else if (/\s/.test(character)) {
      push()
    } else {
      current += character
    }
  }
  if (quote) return undefined
  push()
  return args.length ? args : undefined
}

/**
 * Tokenizes the small command representation accepted by platform actions.
 * This is deliberately shell-free: callers receive argv, never a command
 * string to pass through a shell.
 */
export function parseCommandArguments(value: string | string[]): string[] | undefined {
  return commandArguments(value)
}

function sameArguments(actual: string[], expected: string[]): boolean {
  return actual.length === expected.length && actual.every((value, index) => value === expected[index])
}

/** Rejects lexical parent traversal before any filesystem resolution occurs. */
export function containsParentTraversal(value: string): boolean {
  return value.split(/[\\/]+/).some(segment => segment === '..')
}

/** Shell home expansion is a path escape when the command is executed by a shell. */
export function containsHomeExpansion(value: string): boolean {
  return value.trim().startsWith('~')
}

/** Shell metacharacters are never accepted in an App Server command request. */
export function hasShellControl(command: string | string[] | null): boolean {
  if (command === null) return false
  if (Array.isArray(command)) return command.some(argument => SHELL_CONTROL.test(argument))
  return SHELL_CONTROL.test(command)
}

function shellBody(args: string[]): string | undefined {
  const executable = basename(args[0] ?? '').toLowerCase()
  if (!['bash', 'sh', 'zsh'].includes(executable)) return undefined
  if (args.length !== 3 || (args[1] !== '-c' && args[1] !== '-lc')) return undefined
  return args[2]
}

/**
 * App Server approval requests carry both the shell invocation and a
 * commandActions projection. The projection is useful for display, but it
 * must not silently disagree with the command that will actually run.
 */
export function commandRepresentationsMatch(
  actual: string | string[] | null,
  action: string | string[],
): boolean {
  if (actual === null) return true
  const actualArgs = commandArguments(actual, false)
  const actionArgs = commandArguments(action)
  if (!actualArgs || !actionArgs) return false
  if (sameArguments(actualArgs, actionArgs)) return true

  const body = shellBody(actualArgs)
  if (body === undefined) return false
  if (typeof action === 'string' && body === action) return true
  const bodyArgs = commandArguments(body)
  return bodyArgs !== undefined && sameArguments(bodyArgs, actionArgs)
}

/**
 * Extracts path-shaped command arguments for a second containment check. This
 * is intentionally conservative: known read commands expose their positional
 * file arguments, while generic commands expose only values that are clearly
 * absolute, home-expanded or traversal-shaped. Ordinary output such as
 * `printf /tmp` is not treated as a filesystem request.
 */
export function commandPathArguments(command: string | string[] | null): string[] {
  const args = commandArguments(command, false)
  if (!args) return []
  // These builtins only emit text. An absolute-looking argument is output,
  // not a resource the shell will open, so it must not create a false path
  // grant or denial.
  if (['printf', 'echo', 'pwd'].includes(args[0] ?? '')) return []
  const executable = args[0] ?? ''
  let positional: string[] = []
  if (executable === 'sed' && args[1] === '-n') {
    positional = args.slice(3)
  } else if (executable === 'cat') {
    positional = args.slice(1).filter(argument => argument !== '--' && !/^-[-A-Za-z]+$/.test(argument))
  } else if (executable === 'head' || executable === 'tail') {
    positional = args.slice(1).filter(argument => argument !== '--' && !argument.startsWith('-') && !/^\d+$/.test(argument))
  } else if (executable === 'wc' || executable === 'diff') {
    positional = args.slice(1).filter(argument => !isFlag(argument))
  } else if (executable === 'find') {
    const rest = args.slice(1)
    const initial = rest[0]
    if (initial) positional.push(initial)
    let pendingValue: string | undefined
    for (const argument of rest.slice(1)) {
      if (pendingValue) {
        pendingValue = undefined
        continue
      }
      if (FIND_VALUE_FLAGS.has(argument)) {
        pendingValue = argument
        continue
      }
      if (!isFlag(argument) && argument !== '--') positional.push(argument)
    }
  } else if (['rm', 'rmdir', 'touch', 'cp', 'mv', 'install', 'mkdir', 'chmod', 'chown', 'truncate', 'tee'].includes(executable)) {
    positional = args.slice(1).filter(argument => argument !== '--' && !argument.startsWith('-'))
  }
  if (positional.length) return positional
  return args.slice(1).flatMap(argument => {
    const candidates = [argument]
    const separator = argument.indexOf('=')
    if (separator >= 0) candidates.push(argument.slice(separator + 1))
    return candidates.filter(candidate =>
      isAbsolute(candidate) || candidate.startsWith('~') || containsParentTraversal(candidate))
  })
}

/**
 * Explicitly small terminal allowlist. It is deliberately not a shell parser:
 * controls, redirections, substitutions and arbitrary executable paths are not
 * accepted by the platform policy.
 */
export function isAllowlistedCommand(command: string | string[] | null): boolean {
  const args = commandArguments(command)
  if (!args) return false
  const executable = args[0] ?? ''
  if (executable.includes('/') || executable.includes('\\')) return false
  const rest = args.slice(1)

  if (executable === 'printf' || executable === 'echo') {
    return rest.length > 0 && rest.length <= 32
  }
  if (executable === 'pwd') return rest.length === 0
  if (executable === 'ls') {
    const allowedFlags = new Set(['-a', '-al', '-la', '-l', '-lh', '--all', '--almost-all', '--long'])
    return rest.length === 0 || rest.every(argument =>
      allowedFlags.has(argument) || argument === '.' || !argument.startsWith('-'))
  }
  if (executable === 'wc') return isSafeWordCount(rest)
  if (executable === 'head' || executable === 'tail') return isSafeLineInspection(rest)
  if (executable === 'find') return isSafeFind(rest)
  if (executable === 'diff') return isSafeDiff(rest)

  if (executable === 'npm') {
    return sameArguments(rest, ['test'])
      || sameArguments(rest, ['run', 'test'])
      || sameArguments(rest, ['run', 'check'])
  }

  if (executable === 'git') return isSafeReadOnlyGit(rest)

  return false
}

function isFlag(argument: string): boolean {
  return argument.startsWith('-') && argument !== '-' && argument !== '--'
}

const WORD_COUNT_FLAGS = new Set(['-l', '-w', '-c', '-m'])

/** `wc arquivo`, `wc -l arquivo`, ... — apenas contagens, apenas arquivos. */
export function isSafeWordCount(rest: string[]): boolean {
  const files = rest.filter(argument => !isFlag(argument))
  if (!files.length) return false
  return rest.every(argument => WORD_COUNT_FLAGS.has(argument) || !isFlag(argument))
}

/** `head`/`tail` restritos a `-n <número>` e arquivos posicionais. */
export function isSafeLineInspection(rest: string[]): boolean {
  let expectingCount = false
  for (const argument of rest) {
    if (expectingCount) {
      if (!/^\d+$/.test(argument)) return false
      expectingCount = false
      continue
    }
    if (argument === '-n') {
      expectingCount = true
      continue
    }
    if (isFlag(argument)) return false
  }
  if (expectingCount) return false
  return rest.some(argument => !isFlag(argument))
}

const DIFF_FLAGS = new Set(['-u', '--unified', '-q', '--brief'])

/**
 * `diff [arquivoA] [arquivoB]` com no máximo dois arquivos posicionais e
 * opções read-only explícitas. Pipes, redirects e substituição já são
 * rejeitados antes; formas com três arquivos ou flags mutantes (-e, -n,
 * --ed, --rcs) continuam fora.
 */
export function isSafeDiff(rest: string[]): boolean {
  const files = rest.filter(argument => !isFlag(argument))
  if (files.length !== 2) return false
  return rest.every(argument => DIFF_FLAGS.has(argument) || !isFlag(argument))
}

const FIND_VALUE_FLAGS = new Set(['-name', '-iname', '-type', '-maxdepth'])

/**
 * `find` somente leitura: caminho inicial obrigatório, predicados de valor
 * limitados (-name/-iname/-type/-maxdepth) e `-print`. -exec, -delete,
 * -fprintf e qualquer predicado desconhecido são rejeitados.
 */
export function isSafeFind(rest: string[]): boolean {
  const initial = rest[0]
  if (!initial || isFlag(initial)) return false
  let pendingValue: string | undefined
  for (const argument of rest.slice(1)) {
    if (pendingValue) {
      if (isFlag(argument)) return false
      if (pendingValue === '-maxdepth' && !/^\d+$/.test(argument)) return false
      if (pendingValue === '-type' && !/^[fd]$/.test(argument)) return false
      pendingValue = undefined
      continue
    }
    if (FIND_VALUE_FLAGS.has(argument)) {
      pendingValue = argument
      continue
    }
    if (argument === '-print') continue
    if (isFlag(argument)) return false
  }
  return !pendingValue
}

const GIT_LOG_TOKENS = new Set(['--oneline', '--stat', '--shortstat', '--name-only', '--name-status'])

/** `git` estritamente read-only: status, diff (sem paths) e log com -n <n>. */
export function isSafeReadOnlyGit(rest: string[]): boolean {
  const subcommand = rest[0]
  if (subcommand === 'status') {
    return rest.length === 1
      || sameArguments(rest.slice(1), ['--short'])
      || sameArguments(rest.slice(1), ['--porcelain'])
  }
  if (subcommand === 'diff') {
    return rest.slice(1).every(argument =>
      ['--stat', '--staged', '--cached', '--name-only', '--shortstat'].includes(argument))
  }
  if (subcommand === 'log') {
    let expectingCount = false
    for (const argument of rest.slice(1)) {
      if (expectingCount) {
        if (!/^\d+$/.test(argument)) return false
        expectingCount = false
        continue
      }
      if (argument === '-n') {
        expectingCount = true
        continue
      }
      if (!GIT_LOG_TOKENS.has(argument)) return false
    }
    return !expectingCount
  }
  return false
}

/**
 * Recognises a deliberately narrow compound command shape for human review.
 *
 * This does not grant execution and it is not part of the automatic allowlist:
 * every clause still has to be independently allowlisted, and the caller must
 * run the normal workspace/path checks before showing an approval card. Shell
 * operators other than a bounded `&&` sequence remain rejected.
 */
export function parseAllowlistedCommandSequence(command: string | string[] | null): string[] | undefined {
  if (typeof command !== 'string' || !command.includes('&&')) return undefined
  const parts = command.split('&&').map(part => part.trim())
  if (parts.length < 2 || parts.length > 8 || parts.some(part => !part)) return undefined
  return parts.every(part => isAllowlistedCommand(part)) ? parts : undefined
}

/**
 * Commands in this subset have no filesystem or network effect when executed
 * by the App Server shell. External tools and commands that can run project
 * scripts remain allowlisted for legacy providers, but require an explicit
 * Consenso decision in the Codex bridge.
 */
export function isAutomaticallySafeCommand(command: string | string[] | null): boolean {
  const args = commandArguments(command)
  if (!args || !isAllowlistedCommand(command)) return false
  return ['printf', 'echo', 'pwd'].includes(args[0] ?? '')
}

/**
 * Read classifications are still checked against the command text. Without
 * this gate a malicious `sed -i`, `find -exec` or script could masquerade as
 * a read action and bypass the write/execute policy.
 */
export function isReadOnlyCommand(command: string | string[] | null): boolean {
  const args = commandArguments(command)
  if (!args) return false
  const executable = args[0] ?? ''
  if (executable === 'pwd' || executable === 'ls') return isAllowlistedCommand(command)
  if (executable === 'cat') return args.length > 1 && args.slice(1).every(argument =>
    argument === '--' || !argument.startsWith('-') || /^-[AbEnstuv]+$/.test(argument))
  if (executable === 'head' || executable === 'tail') return isSafeLineInspection(args.slice(1))
  if (executable === 'wc') return isSafeWordCount(args.slice(1))
  if (executable === 'diff') return isSafeDiff(args.slice(1))
  if (executable === 'find') return isSafeFind(args.slice(1))
  if (executable === 'git') return isSafeReadOnlyGit(args.slice(1))
  if (executable === 'sed') {
    const rest = args.slice(1)
    return rest.length >= 3
      && rest[0] === '-n'
      && /^(?:[0-9]+)(?:,[0-9]+)?p$/.test(rest[1] ?? '')
      && rest.slice(2).every(argument => !argument.startsWith('-'))
  }
  return false
}
