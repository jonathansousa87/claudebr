import assert from 'node:assert/strict'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import {
  assertProviderProfileReady,
  buildClaudeEnvironment,
  claudeProfileSdkOptions,
  defaultClaudeProviderProfiles,
  validateClaudeProviderProfiles,
  type ProfileFileAccess,
} from './provider-profiles.js'

describe('provider profiles', () => {
  test('resolves primary and implementer directories from the provided home directory', () => {
    const profiles = defaultClaudeProviderProfiles('/users/example')

    assert.deepEqual(profiles.primary, {
      id: 'primary',
      role: 'subscription',
      configDir: join('/users/example', '.claude'),
      label: 'Assinatura Anthropic',
    })
    assert.deepEqual(profiles.implementer, {
      id: 'implementer',
      role: 'gateway',
      configDir: join('/users/example', '.claudebr', 'profiles', 'implementer'),
      label: 'Implementador econômico',
    })
  })

  test('isolates provider credentials and routes without mutating the inherited environment', () => {
    const inherited: NodeJS.ProcessEnv = {
      PATH: '/usr/bin',
      HOME: '/users/example',
      TMPDIR: '/tmp/example',
      PROJECT_FLAG: 'keep-me',
      ANTHROPIC_BASE_URL: 'https://gateway.example',
      ANTHROPIC_AUTH_TOKEN: 'gateway-secret',
      ANTHROPIC_API_KEY: 'api-secret',
      ANTHROPIC_MODEL: 'external-model',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'external-sonnet',
      CLAUDE_CODE_OAUTH_TOKEN: 'oauth-secret',
      CLAUDE_CONFIG_DIR: '/wrong/profile',
      CLAUDE_CODE_USE_BEDROCK: '1',
      CLAUDE_CODE_USE_VERTEX: '1',
      CLAUDE_CODE_USE_FOUNDRY: '1',
    }
    const before = { ...inherited }
    const profiles = defaultClaudeProviderProfiles('/users/example')

    const primary = buildClaudeEnvironment({ inherited, profile: profiles.primary })
    const implementer = buildClaudeEnvironment({ inherited, profile: profiles.implementer })

    for (const environment of [primary, implementer]) {
      assert.equal(environment.PATH, '/usr/bin')
      assert.equal(environment.HOME, '/users/example')
      assert.equal(environment.TMPDIR, '/tmp/example')
      assert.equal(environment.PROJECT_FLAG, 'keep-me')
      assert.equal(environment.ANTHROPIC_BASE_URL, undefined)
      assert.equal(environment.ANTHROPIC_AUTH_TOKEN, undefined)
      assert.equal(environment.ANTHROPIC_API_KEY, undefined)
      assert.equal(environment.ANTHROPIC_MODEL, undefined)
      assert.equal(environment.ANTHROPIC_DEFAULT_SONNET_MODEL, undefined)
      assert.equal(environment.CLAUDE_CODE_OAUTH_TOKEN, undefined)
      assert.equal(environment.CLAUDE_CODE_USE_BEDROCK, undefined)
      assert.equal(environment.CLAUDE_CODE_USE_VERTEX, undefined)
      assert.equal(environment.CLAUDE_CODE_USE_FOUNDRY, undefined)
    }
    assert.equal(primary.CLAUDE_CONFIG_DIR, undefined)
    assert.equal(implementer.CLAUDE_CONFIG_DIR, profiles.implementer.configDir)
    assert.deepEqual(inherited, before)
  })

  test('reports directory, subscription credential and route collisions by category', async () => {
    const profiles = defaultClaudeProviderProfiles('/users/example')
    const sameDirectory = {
      ...profiles,
      implementer: { ...profiles.implementer, configDir: profiles.primary.configDir },
    }

    assert.deepEqual(await validateClaudeProviderProfiles(sameDirectory, fakeFiles({})), {
      primary: { id: 'primary', ready: false, issue: 'directory-collision' },
      implementer: { id: 'implementer', ready: false, issue: 'directory-collision' },
    })

    const statuses = await validateClaudeProviderProfiles(
      profiles,
      fakeFiles({
        [join(profiles.primary.configDir, 'settings.json')]: JSON.stringify({
          env: { ANTHROPIC_BASE_URL: 'https://external.example' },
        }),
        [join(profiles.implementer.configDir, 'settings.json')]: JSON.stringify({
          env: {
            ANTHROPIC_BASE_URL: 'http://localhost:20128',
            ANTHROPIC_AUTH_TOKEN: 'gateway-token-sentinel',
          },
        }),
        [join(profiles.implementer.configDir, '.credentials.json')]: 'oauth-sentinel',
      }),
    )

    assert.deepEqual(statuses, {
      primary: { id: 'primary', ready: false, issue: 'route-collision' },
      implementer: { id: 'implementer', ready: false, issue: 'credential-collision' },
    })
    assert.doesNotMatch(JSON.stringify(statuses), /external|gateway-token|oauth-sentinel/)
  })

  test('keeps the primary ready when the implementer is absent or configured independently', async () => {
    const profiles = defaultClaudeProviderProfiles('/users/example')

    assert.deepEqual(await validateClaudeProviderProfiles(profiles, fakeFiles({})), {
      primary: { id: 'primary', ready: true },
      implementer: { id: 'implementer', ready: false, issue: 'missing-config' },
    })

    assert.deepEqual(
      await validateClaudeProviderProfiles(
        profiles,
        fakeFiles({
          [join(profiles.implementer.configDir, 'settings.json')]: JSON.stringify({
            env: {
              ANTHROPIC_BASE_URL: 'http://localhost:20128',
              ANTHROPIC_AUTH_TOKEN: 'gateway-token-sentinel',
            },
          }),
        }),
      ),
      {
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: true },
      },
    )
  })

  test('builds the common SDK options with all isolated settings sources', () => {
    const profile = defaultClaudeProviderProfiles('/users/example').implementer

    assert.deepEqual(
      claudeProfileSdkOptions(profile, {
        PATH: '/usr/bin',
        ANTHROPIC_AUTH_TOKEN: 'inherited-secret',
      }),
      {
        env: {
          PATH: '/usr/bin',
          CLAUDE_CONFIG_DIR: profile.configDir,
        },
        settingSources: ['user', 'project', 'local'],
      },
    )
  })

  test('blocks only the explicitly required invalid profile with an actionable message', () => {
    assert.doesNotThrow(() =>
      assertProviderProfileReady({ id: 'primary', ready: true }),
    )
    assert.throws(
      () =>
        assertProviderProfileReady({
          id: 'implementer',
          ready: false,
          issue: 'credential-collision',
        }),
      /Implementador econômico.*credenciais da assinatura/i,
    )
  })
})

function fakeFiles(entries: Record<string, string>): ProfileFileAccess {
  return {
    exists: async path => Object.hasOwn(entries, path),
    readText: async path => {
      const value = entries[path]
      if (value === undefined) throw new Error('Arquivo não encontrado.')
      return value
    },
  }
}
