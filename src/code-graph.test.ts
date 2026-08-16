import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  codeGraphInvocation,
  inspectCodeGraph,
  updateCodeGraph,
  type RunCodeGraph,
} from './code-graph.js'

const cwd = '/workspace/project'

function successfulRunner(): RunCodeGraph {
  return async args => {
    if (args[0] === 'status') {
      return JSON.stringify({
        nodes: 246,
        edges: 1776,
        files: 13,
        languages: ['typescript', 'javascript'],
        last_updated: '2026-08-16T00:00:31',
        built_on_branch: 'main',
        built_at_commit: 'abc123',
        current_branch: 'main',
        current_sha: 'abc123',
      })
    }
    if (args[0] === 'detect-changes') {
      return JSON.stringify({
        summary: 'Analyzed 2 changed file(s)',
        risk_score: 0.8,
        changed_functions: [
          {
            name: 'createWebServer',
            file_path: `${cwd}/src/web-server.ts`,
            line_start: 776,
            is_test: false,
            risk_score: 0.8,
          },
          {
            name: 'test:serves the graph panel',
            file_path: `${cwd}/src/web-server.test.ts`,
            line_start: 800,
            is_test: true,
            risk_score: 0.05,
          },
        ],
        affected_flows: [{ name: 'createWebServer' }],
        test_gaps: [{
          name: 'createWebServer',
          file: `${cwd}/src/web-server.ts`,
          line_start: 776,
        }],
        review_priorities: [{
          name: 'createWebServer',
          file_path: `${cwd}/src/web-server.ts`,
          line_start: 776,
          risk_score: 0.8,
        }],
        context_savings: { saved_tokens: 12000, saved_percent: 91 },
      })
    }
    if (args[0] === 'impact') {
      return JSON.stringify({
        summary: 'Blast radius for 2 changed file(s)',
        changed_files: ['src/web-server.ts', 'src/web-server.test.ts'],
        impacted_files: ['src/codex-app-server.ts', 'src/codex-app-server.test.ts'],
        total_impacted: 14,
        truncated: false,
      })
    }
    throw new Error(`Comando inesperado: ${args.join(' ')}`)
  }
}

describe('code-review-graph project panel', () => {
  test('uses a direct executable and fixed subcommands on Linux and Windows', () => {
    assert.deepEqual(codeGraphInvocation(['status'], 'linux'), {
      command: 'code-review-graph',
      args: ['status'],
    })
    assert.deepEqual(codeGraphInvocation(['status'], 'win32'), {
      command: 'code-review-graph.exe',
      args: ['status'],
    })
  })

  test('combines graph status, current changes, impact and related tests', async () => {
    const snapshot = await inspectCodeGraph(cwd, { run: successfulRunner() })

    assert.equal(snapshot.state, 'ready')
    assert.deepEqual(snapshot.graph, {
      nodes: 246,
      edges: 1776,
      files: 13,
      languages: ['typescript', 'javascript'],
      lastUpdated: '2026-08-16T00:00:31',
      builtOnBranch: 'main',
      builtAtCommit: 'abc123',
      currentBranch: 'main',
      currentSha: 'abc123',
    })
    assert.equal(snapshot.analysis?.riskScore, 0.8)
    assert.deepEqual(snapshot.analysis?.changedFiles, ['src/web-server.ts', 'src/web-server.test.ts'])
    assert.deepEqual(snapshot.analysis?.impactedFiles, [
      'src/codex-app-server.ts',
      'src/codex-app-server.test.ts',
    ])
    assert.deepEqual(snapshot.analysis?.relatedTests, [
      'src/web-server.test.ts',
      'src/codex-app-server.test.ts',
    ])
    assert.deepEqual(snapshot.analysis?.testGaps, [{
      name: 'createWebServer',
      file: 'src/web-server.ts',
      line: 776,
    }])
    assert.equal(snapshot.analysis?.totalImpacted, 14)
  })

  test('marks a graph built at another commit as stale', async () => {
    const run = successfulRunner()
    const snapshot = await inspectCodeGraph(cwd, {
      run: async (args, options) => {
        const output = await run(args, options)
        if (args[0] !== 'status') return output
        return output.replaceAll('"current_sha":"abc123"', '"current_sha":"def456"')
      },
    })

    assert.equal(snapshot.state, 'stale')
  })

  test('treats the plain no-changes response as an empty successful analysis', async () => {
    const run = successfulRunner()
    const snapshot = await inspectCodeGraph(cwd, {
      run: async (args, options) => {
        if (args[0] === 'detect-changes') return 'No changes detected.\n'
        if (args[0] === 'impact') {
          return JSON.stringify({
            status: 'ok',
            summary: 'No changed files detected.',
            changed_files: [],
            impacted_files: [],
            truncated: false,
            total_impacted: 0,
          })
        }
        return run(args, options)
      },
    })

    assert.equal(snapshot.state, 'ready')
    assert.equal(snapshot.analysisError, undefined)
    assert.deepEqual(snapshot.analysis, {
      summary: 'No changes detected.',
      impactSummary: 'No changed files detected.',
      riskScore: 0,
      changedFiles: [],
      impactedFiles: [],
      changedSymbols: 0,
      affectedFlows: [],
      totalImpacted: 0,
      impactTruncated: false,
      reviewPriorities: [],
      testGaps: [],
      relatedTests: [],
      contextSavings: undefined,
    })
  })

  test('reports an unavailable graph without breaking the caller', async () => {
    const snapshot = await inspectCodeGraph(cwd, {
      run: async () => {
        const error = new Error('spawn code-review-graph ENOENT') as NodeJS.ErrnoException
        error.code = 'ENOENT'
        throw error
      },
    })

    assert.equal(snapshot.state, 'missing')
    assert.match(snapshot.error ?? '', /não foi encontrado/i)
  })

  test('updates only the current project and streams command output', async () => {
    const output: string[] = []
    let receivedArgs: string[] = []
    await updateCodeGraph(cwd, {
      run: async (args, options) => {
        receivedArgs = args
        options?.onOutput?.({ stream: 'stdout', text: '17 files updated\n' })
        return '17 files updated\n'
      },
      onOutput: event => output.push(`${event.stream}:${event.text}`),
    })

    assert.deepEqual(receivedArgs, ['update', '--repo', cwd, '--brief'])
    assert.deepEqual(output, ['stdout:17 files updated\n'])
  })
})
