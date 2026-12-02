import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(
  new URL('./configure-publish-settings.js', import.meta.url)
)
const RUN_ID = '1658821493'
const RUN_ATTEMPT = '1'
const RUN_SUFFIX = `-run-${RUN_ID}-attempt-${RUN_ATTEMPT}`
let directory
let outputFile

// Git hooks export variables such as GIT_DIR and GIT_INDEX_FILE. Drop them so the
// helpers only touch the temporary repository, never the repository being committed to.
const REPOSITORY_ENV_VARS = execFileSync(
  'git',
  ['rev-parse', '--local-env-vars'],
  {
    encoding: 'utf8'
  }
)
  .split('\n')
  .filter(Boolean)

function isolatedEnv(overrides = {}) {
  const env = { ...process.env, ...overrides }
  for (const name of REPOSITORY_ENV_VARS) {
    delete env[name]
  }
  return env
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'configure-publish-settings-'))
  outputFile = join(directory, 'output')
  writeFileSync(outputFile, '')
  git('init', '--quiet')
  git('commit', '--allow-empty', '--quiet', '-m', 'Initial commit')
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(directory, { recursive: true, force: true })
})

function git(...args) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=Publishing test',
      '-c',
      'user.email=publishing-test@example.invalid',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'tag.gpgsign=false',
      '-c',
      'core.hooksPath=/dev/null',
      ...args
    ],
    {
      cwd: directory,
      env: isolatedEnv({
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1'
      }),
      encoding: 'utf8'
    }
  )
}

function runScript(
  branch,
  output = outputFile,
  { runId = RUN_ID, runAttempt = RUN_ATTEMPT, cwd = directory } = {}
) {
  const env = isolatedEnv()
  delete env.GITHUB_REF_NAME
  delete env.GITHUB_OUTPUT
  delete env.GITHUB_RUN_ID
  delete env.GITHUB_RUN_ATTEMPT
  if (branch !== undefined) {
    env.GITHUB_REF_NAME = branch
  }
  if (output !== undefined) {
    env.GITHUB_OUTPUT = output
  }
  if (runId) {
    env.GITHUB_RUN_ID = runId
  }
  if (runAttempt) {
    env.GITHUB_RUN_ATTEMPT = runAttempt
  }
  return spawnSync(process.execPath, [script], { env, cwd, encoding: 'utf8' })
}

test('ignores repository variables inherited from a Git hook', () => {
  const outer = mkdtempSync(join(tmpdir(), 'configure-publish-settings-outer-'))
  const outerGit = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Outer',
        '-c',
        'user.email=outer@example.invalid',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'tag.gpgsign=false',
        ...args
      ],
      {
        cwd: outer,
        env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null' },
        encoding: 'utf8'
      }
    )
  try {
    outerGit('init', '--quiet')
    outerGit('commit', '--allow-empty', '--quiet', '-m', 'Outer commit')
    outerGit('tag', '1.6.0')
    vi.stubEnv('GIT_DIR', join(outer, '.git'))
    vi.stubEnv('GIT_INDEX_FILE', join(outer, '.git', 'index'))
    vi.stubEnv('GIT_WORK_TREE', outer)

    git('tag', 'inner-only')
    const result = runScript('feature/FISB-1234-upload-documents')

    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(git('tag').split('\n').filter(Boolean)).toEqual(['inner-only'])
    expect(outerGit('tag').split('\n').filter(Boolean)).toEqual(['1.6.0'])
    expect(outerGit('config', '--get', 'core.bare').trim()).toBe('false')
  } finally {
    rmSync(outer, { recursive: true, force: true })
  }
})

test('preserves normal releases and Docker Hub publishing for main', () => {
  git('tag', '1.6.0')
  const result = runScript('main')

  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(readFileSync(outputFile, 'utf8')).toBe(
    'prerelease=false\nprerelease-suffix=\npush-dockerhub=true\n'
  )
})

test.each([
  ['feature/FISB-1234-upload-documents', '1.6.0', false],
  ['feature/FISB-1234-upload-documents', 'v1.6.0', true],
  ['bugfix/FISB-1234-fix-upload', '1.6.0', true],
  ['bugfix/FISB-1234-fix-upload', 'v1.6.0', false],
  ['ci/FISB-1234-build-image', '1.6.0', false],
  ['ci/FISB-1234-build-image', 'v1.6.0', true],
  ['chore/FISB-1234-update-dependencies', '1.6.0', false],
  ['chore/FISB-1234-update-dependencies', 'v1.6.0', true]
])(
  'rejects released HEAD on %s with stable tag %s (annotated: %s)',
  (branch, tag, annotated) => {
    git('tag', ...(annotated ? ['-a', '-m', 'Stable release'] : []), tag)
    git('checkout', '--quiet', '-b', branch)

    const result = runScript(branch)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('already-released commit')
    expect(result.stderr).toContain(tag)
    expect(result.stderr).toContain('Add a new commit after the stable release')
    expect(readFileSync(outputFile, 'utf8')).toBe('')
  }
)

test('rejects a stable tag even when HEAD also has a prerelease tag', () => {
  git('tag', '1.6.0')
  git('tag', `1.7.0-feature-fisb-139-upload${RUN_SUFFIX}.0`)

  const result = runScript('feature/FISB-139-upload')

  expect(result.status).toBe(1)
  expect(result.stderr).toContain('already-released commit (1.6.0)')
  expect(readFileSync(outputFile, 'utf8')).toBe('')
})

test.each([
  '1.7.0-feature-fisb-139-upload-run-123-attempt-1.0',
  'v1.7.0-beta.0',
  'deployment-marker'
])('allows HEAD carrying only a non-stable tag: %s', (tag) => {
  git('tag', tag)

  const result = runScript('feature/FISB-139-upload')

  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(readFileSync(outputFile, 'utf8')).toBe(
    `prerelease=true\nprerelease-suffix=feature-fisb-139-upload${RUN_SUFFIX}\npush-dockerhub=false\n`
  )
})

test('allows a new commit after a stable release with detached HEAD', () => {
  git('tag', '-a', '-m', 'Stable release', '1.6.0')
  git('commit', '--allow-empty', '--quiet', '-m', 'Feature changes')
  git('checkout', '--quiet', '--detach')

  const result = runScript('feature/FISB-139-upload')

  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(readFileSync(outputFile, 'utf8')).toBe(
    `prerelease=true\nprerelease-suffix=feature-fisb-139-upload${RUN_SUFFIX}\npush-dockerhub=false\n`
  )
})

test('uses trusted Git without relying on PATH for tags and history', () => {
  git('tag', '1.6.0')
  git('commit', '--allow-empty', '--quiet', '-m', 'Feature changes')
  vi.stubEnv('PATH', directory)

  const result = runScript('feature/FISB-139-upload')

  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(readFileSync(outputFile, 'utf8')).toBe(
    `prerelease=true\nprerelease-suffix=feature-fisb-139-upload${RUN_SUFFIX}\npush-dockerhub=false\n`
  )
})

test('fails without publishing outputs when Git cannot resolve HEAD', () => {
  git('init', '--quiet', 'empty-repository')

  const result = runScript('feature/FISB-139-upload', outputFile, {
    cwd: join(directory, 'empty-repository')
  })

  expect(result.status).toBe(1)
  expect(result.stderr).toContain('git tag --points-at HEAD')
  expect(readFileSync(outputFile, 'utf8')).toBe('')
})

test.each([
  ['feature/FISB-139-upload', '1.6.0', false],
  ['bugfix/FISB-139-upload', 'v1.6.0', true],
  ['ci/FISB-139-build', '1.6.0', true]
])(
  'rejects #none history for %s after %s (annotated: %s)',
  (branch, tag, annotated) => {
    git('tag', ...(annotated ? ['-a', '-m', 'Stable release'] : []), tag)
    for (const message of [
      'First change',
      'Second change',
      'Third change',
      'Documentation update\n\n#none',
      'Fifth change'
    ]) {
      git('commit', '--allow-empty', '--quiet', '-m', message)
    }

    const result = runScript(branch)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain(
      `commit history since ${tag} contains #none`
    )
    expect(result.stderr).toContain('CDP would reuse the stable ECR image tag')
    expect(readFileSync(outputFile, 'utf8')).toBe('')
  }
)

test('a prior prerelease tag does not reset the #none comparison history', () => {
  git('tag', '1.6.0')
  git('commit', '--allow-empty', '--quiet', '-m', 'First change')
  expect(runScript('feature/FISB-139-upload').status).toBe(0)
  git('tag', `1.7.0-feature-fisb-139-upload${RUN_SUFFIX}.0`)
  writeFileSync(outputFile, '')
  git('commit', '--allow-empty', '--quiet', '-m', 'Documentation update #none')
  git('tag', '1.7.0-feature-fisb-139-upload-run-123-attempt-1.0')
  git('commit', '--allow-empty', '--quiet', '-m', 'Further changes')

  const result = runScript('feature/FISB-139-upload', outputFile, {
    runId: '1658821500'
  })

  expect(result.status).toBe(1)
  expect(result.stderr).toContain('commit history since 1.6.0 contains #none')
  expect(readFileSync(outputFile, 'utf8')).toBe('')
})

test.each(['#major', '#minor', '#patch'])(
  'allows %s to override #none anywhere in the compared history',
  (token) => {
    git('tag', '1.6.0')
    git('commit', '--allow-empty', '--quiet', '-m', `Explicit bump ${token}`)
    git(
      'commit',
      '--allow-empty',
      '--quiet',
      '-m',
      'Documentation update #none'
    )
    git('commit', '--allow-empty', '--quiet', '-m', 'Further changes')

    const result = runScript('feature/FISB-139-upload')

    expect(result.status).toBe(0)
    expect(result.stderr).toBe('')
    expect(readFileSync(outputFile, 'utf8')).toBe(
      `prerelease=true\nprerelease-suffix=feature-fisb-139-upload${RUN_SUFFIX}\npush-dockerhub=false\n`
    )
  }
)

test('uses the newest reachable stable commit rather than the highest version', () => {
  git('tag', '9.0.0')
  git('commit', '--allow-empty', '--quiet', '-m', 'Documentation update #none')
  vi.stubEnv('GIT_COMMITTER_DATE', '2030-01-01T00:00:00Z')
  git('commit', '--allow-empty', '--quiet', '-m', 'Later release')
  git('tag', '1.6.0')
  git('commit', '--allow-empty', '--quiet', '-m', 'Further changes')

  const result = runScript('feature/FISB-139-upload')

  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(readFileSync(outputFile, 'utf8')).toBe(
    `prerelease=true\nprerelease-suffix=feature-fisb-139-upload${RUN_SUFFIX}\npush-dockerhub=false\n`
  )
})

test('a later explicit bump unblocks a previously rejected #none history', () => {
  git('tag', '1.6.0')
  git('commit', '--allow-empty', '--quiet', '-m', 'Documentation update #none')
  expect(runScript('feature/FISB-139-upload').status).toBe(1)
  expect(readFileSync(outputFile, 'utf8')).toBe('')
  git('commit', '--allow-empty', '--quiet', '-m', 'Release changes #patch')

  const result = runScript('feature/FISB-139-upload')

  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(readFileSync(outputFile, 'utf8')).toBe(
    `prerelease=true\nprerelease-suffix=feature-fisb-139-upload${RUN_SUFFIX}\npush-dockerhub=false\n`
  )
})

test('ignores stable tags on unrelated branches', () => {
  git('tag', '1.6.0')
  const base = git('rev-parse', 'HEAD').trim()
  git('checkout', '--quiet', '-b', 'unrelated')
  git('commit', '--allow-empty', '--quiet', '-m', 'Unrelated release')
  git('tag', '9.0.0')
  git('checkout', '--quiet', '--detach', base)
  git('commit', '--allow-empty', '--quiet', '-m', 'Documentation update #none')

  const result = runScript('feature/FISB-139-upload')

  expect(result.status).toBe(1)
  expect(result.stderr).toContain('commit history since 1.6.0 contains #none')
  expect(readFileSync(outputFile, 'utf8')).toBe('')
})

test.each(['Regular change', 'Documentation update none', 'Update #NONE'])(
  'allows history without the literal #none token: %s',
  (message) => {
    git('tag', '1.6.0')
    git('commit', '--allow-empty', '--quiet', '-m', message)

    const result = runScript('feature/FISB-139-upload')

    expect(result.status).toBe(0)
    expect(result.stderr).toBe('')
  }
)

test('preserves main publishing when unreleased history contains #none', () => {
  git('tag', '1.6.0')
  git('commit', '--allow-empty', '--quiet', '-m', 'Documentation update #none')

  const result = runScript('main')

  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(readFileSync(outputFile, 'utf8')).toBe(
    'prerelease=false\nprerelease-suffix=\npush-dockerhub=true\n'
  )
})

test.each([
  ['feature/FISB-1234-upload-documents', 'feature-fisb-1234-upload-documents'],
  ['bugfix/FISB-1234-fix-upload', 'bugfix-fisb-1234-fix-upload'],
  ['ci/FISB-1234-build-image', 'ci-fisb-1234-build-image'],
  [
    'chore/FISB-1234-update-dependencies',
    'chore-fisb-1234-update-dependencies'
  ],
  ['feature/FISB-1-a', 'feature-fisb-1-a'],
  ['feature/FISB-1234-123', 'feature-fisb-1234-123'],
  ['bugfix/FISB-1234567-fix-2-errors', 'bugfix-fisb-1234567-fix-2-errors']
])('uses an ECR-only full-branch prerelease for %s', (branch, suffix) => {
  const result = runScript(branch)

  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(readFileSync(outputFile, 'utf8')).toBe(
    `prerelease=true\nprerelease-suffix=${suffix}${RUN_SUFFIX}\npush-dockerhub=false\n`
  )
})

test('keeps suffixes distinct for branches sharing the same Jira ticket', () => {
  const branches = [
    'feature/FISB-139-upload',
    'bugfix/FISB-139-upload',
    'ci/FISB-139-upload',
    'chore/FISB-139-upload',
    'feature/FISB-139-download'
  ]
  const suffixes = branches.map((branch) => {
    writeFileSync(outputFile, '')
    expect(runScript(branch).status).toBe(0)
    const suffix = readFileSync(outputFile, 'utf8')
      .split('\n')
      .find((line) => line.startsWith('prerelease-suffix='))
      .slice('prerelease-suffix='.length)
    expect(suffix).toBe(
      `${branch.toLowerCase().replace('/', '-')}${RUN_SUFFIX}`
    )
    expect(suffix).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    return suffix
  })

  expect(new Set(suffixes).size).toBe(branches.length)
})

test('preserves a 120-character suffix without truncation', () => {
  const branch = 'feature/FISB-139-'.padEnd(120 - RUN_SUFFIX.length, 'a')
  const result = runScript(branch)

  expect(result.status).toBe(0)
  expect(readFileSync(outputFile, 'utf8')).toBe(
    `prerelease=true\nprerelease-suffix=${branch.toLowerCase().replace('/', '-')}${RUN_SUFFIX}\npush-dockerhub=false\n`
  )
  const imageTag = `0.0.0-${branch.toLowerCase().replace('/', '-')}${RUN_SUFFIX}.0`
  expect(imageTag).toHaveLength(128)
})

test('rejects a suffix that cannot fit even the shortest Docker version tag', () => {
  const result = runScript(
    'feature/FISB-139-'.padEnd(121 - RUN_SUFFIX.length, 'a')
  )

  expect(result.status).toBe(1)
  expect(result.stderr).toContain(
    'prerelease suffix, including the run ID and attempt, must not exceed 120 characters'
  )
  expect(result.stderr).toContain(
    'actual version may require a shorter branch name'
  )
  expect(readFileSync(outputFile, 'utf8')).toBe('')
})

test('keeps publishes on the same branch distinct across runs and reruns', () => {
  const branch = 'feature/FISB-139-upload'
  const runs = [
    { runId: RUN_ID, runAttempt: '1' },
    { runId: RUN_ID, runAttempt: '2' },
    { runId: '1658821500', runAttempt: '1' }
  ]
  const suffixes = runs.map((run) => {
    writeFileSync(outputFile, '')
    const result = runScript(branch, outputFile, run)

    expect(result.status).toBe(0)
    expect(result.stderr).toBe('')
    const suffix = `${branch.toLowerCase().replace('/', '-')}-run-${run.runId}-attempt-${run.runAttempt}`
    expect(readFileSync(outputFile, 'utf8')).toBe(
      `prerelease=true\nprerelease-suffix=${suffix}\npush-dockerhub=false\n`
    )
    return suffix
  })

  expect(new Set(suffixes.map((suffix) => `1.6.0-${suffix}.0`)).size).toBe(3)
})

test.each(['runId', 'runAttempt'])(
  'rejects missing or malformed %s without writing publishing outputs',
  (field) => {
    for (const value of ['', '0', '-1', '1.5', 'abc', '01', '1\n', ' 1']) {
      const result = runScript('feature/FISB-139-upload', outputFile, {
        [field]: value
      })

      expect(result.status).toBe(1)
      expect(result.stderr).toContain(
        'GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT must be positive integers'
      )
      expect(readFileSync(outputFile, 'utf8')).toBe('')
    }
  }
)

test.each([
  { runId: '', runAttempt: '' },
  { runId: 'invalid', runAttempt: 'invalid' }
])('does not require run identifiers for main: %j', (run) => {
  const result = runScript('main', outputFile, run)

  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(readFileSync(outputFile, 'utf8')).toBe(
    'prerelease=false\nprerelease-suffix=\npush-dockerhub=true\n'
  )
})

test('includes longer run IDs and attempts in the suffix length check', () => {
  const branch = 'feature/FISB-139-'.padEnd(120 - RUN_SUFFIX.length, 'a')
  const result = runScript(branch, outputFile, {
    runId: `${RUN_ID}0`,
    runAttempt: '10'
  })

  expect(result.status).toBe(1)
  expect(result.stderr).toContain('Publish branch is too long')
  expect(readFileSync(outputFile, 'utf8')).toBe('')
})

test.each([
  'develop',
  'feature/FISB-1234',
  'bugfix/FISB-1234',
  'ci/FISB-1234',
  'chore/FISB-1234',
  'chore/fisb-1234-update-dependencies',
  'chore/FISB-1234-Update-dependencies',
  'chore/FISB-1234-update--dependencies',
  'hotfix/FISB-1234-fix-upload',
  'Feature/FISB-1234',
  'feature/fisb-1234',
  'feature/OTHER-1234',
  'feature/FISB-',
  'feature/FISB-abc',
  'feature/FISB-1234abc',
  'feature/FISB-1234-',
  'feature/FISB-1234-Upload',
  'feature/FISB-1234-upload_documents',
  'feature/FISB-1234-upload--documents',
  'feature/FISB-1234/upload-documents',
  'feature/nested/FISB-1234',
  'feature/FISB-1234-$(echo-injected)'
])('rejects %s without writing publishing outputs', (branch) => {
  const result = runScript(branch)

  expect(result.status).toBe(1)
  expect(result.stderr).toContain('Invalid publish branch')
  for (const prefix of ['feature', 'bugfix', 'ci', 'chore']) {
    expect(result.stderr).toContain(`${prefix}/FISB-<digits>-<description>`)
  }
  expect(result.stderr).toContain('description is required')
  expect(readFileSync(outputFile, 'utf8')).toBe('')
})

test('fails explicitly when the branch environment variable is missing', () => {
  const result = runScript(undefined)

  expect(result.status).toBe(1)
  expect(result.stderr).toContain(
    'GITHUB_REF_NAME and GITHUB_OUTPUT are required'
  )
  expect(readFileSync(outputFile, 'utf8')).toBe('')
})

test('fails explicitly when the output environment variable is missing', () => {
  const result = runScript('main', '')

  expect(result.status).toBe(1)
  expect(result.stderr).toContain(
    'GITHUB_REF_NAME and GITHUB_OUTPUT are required'
  )
  expect(readFileSync(outputFile, 'utf8')).toBe('')
})

test('fails explicitly when the output file cannot be written', () => {
  const result = runScript('main', join(directory, 'missing', 'output'))

  expect(result.status).toBe(1)
  expect(result.stderr).toContain('ENOENT')
  expect(readFileSync(outputFile, 'utf8')).toBe('')
})

test('allows #none history when no stable release tag is reachable', () => {
  git('tag', 'v1.0.0-beta.0')
  git('commit', '--allow-empty', '--quiet', '-m', 'Documentation update #none')

  const result = runScript('feature/FISB-139-upload')

  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(readFileSync(outputFile, 'utf8')).toBe(
    `prerelease=true\nprerelease-suffix=feature-fisb-139-upload${RUN_SUFFIX}\npush-dockerhub=false\n`
  )
})

test('appends publishing outputs without replacing existing content', () => {
  writeFileSync(outputFile, 'existing=value\n')

  const result = runScript('main')

  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(readFileSync(outputFile, 'utf8')).toBe(
    'existing=value\nprerelease=false\nprerelease-suffix=\npush-dockerhub=true\n'
  )
})

describe('script entry-point boundaries', () => {
  let executeGit
  let appendOutput

  beforeEach(() => {
    vi.resetModules()
    executeGit = vi.fn()
    appendOutput = vi.fn()
    vi.doMock('node:child_process', () => ({ execFileSync: executeGit }))
    vi.doMock('node:fs', () => ({ appendFileSync: appendOutput }))
    vi.stubEnv('GITHUB_REF_NAME', 'feature/FISB-139-upload')
    vi.stubEnv('GITHUB_OUTPUT', outputFile)
    vi.stubEnv('GITHUB_RUN_ID', RUN_ID)
    vi.stubEnv('GITHUB_RUN_ATTEMPT', RUN_ATTEMPT)
  })

  afterEach(() => {
    vi.doUnmock('node:child_process')
    vi.doUnmock('node:fs')
    vi.resetModules()
  })

  test('main writes once without inspecting Git or validating run identifiers', async () => {
    vi.stubEnv('GITHUB_REF_NAME', 'main')
    vi.stubEnv('GITHUB_RUN_ID', 'invalid')
    vi.stubEnv('GITHUB_RUN_ATTEMPT', '')

    await import('./configure-publish-settings.js')

    expect(executeGit).not.toHaveBeenCalled()
    expect(appendOutput).toHaveBeenCalledExactlyOnceWith(
      outputFile,
      'prerelease=false\nprerelease-suffix=\npush-dockerhub=true\n'
    )
  })

  test.each([
    [
      { GITHUB_REF_NAME: '', GITHUB_OUTPUT: '' },
      'GITHUB_REF_NAME and GITHUB_OUTPUT are required'
    ],
    [
      { GITHUB_REF_NAME: 'invalid', GITHUB_OUTPUT: '' },
      'GITHUB_REF_NAME and GITHUB_OUTPUT are required'
    ],
    [
      { GITHUB_REF_NAME: 'invalid', GITHUB_RUN_ID: '0' },
      'Invalid publish branch.'
    ],
    [
      {
        GITHUB_REF_NAME: 'feature/FISB-139-'.padEnd(121, 'a'),
        GITHUB_RUN_ID: '0'
      },
      'GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT must be positive integers for prerelease publishing'
    ],
    [
      { GITHUB_REF_NAME: 'feature/FISB-139-'.padEnd(121, 'a') },
      'Publish branch is too long:'
    ]
  ])(
    'validates %j before inspecting Git or writing outputs',
    async (env, error) => {
      for (const [key, value] of Object.entries(env)) {
        vi.stubEnv(key, value)
      }

      await expect(import('./configure-publish-settings.js')).rejects.toThrow(
        error
      )

      expect(executeGit).not.toHaveBeenCalled()
      expect(appendOutput).not.toHaveBeenCalled()
    }
  )

  test('preserves stable tag matching and HEAD tag ordering before reading history', async () => {
    executeGit.mockReturnValue('v2.0.0\n2.0.0-beta.0\n1.0.0\nV3.0.0\n')

    await expect(import('./configure-publish-settings.js')).rejects.toThrow(
      'Cannot publish a prerelease from an already-released commit (v2.0.0, 1.0.0). Add a new commit after the stable release before publishing; CDP would otherwise reuse a stable ECR image tag.'
    )

    expect(executeGit).toHaveBeenCalledExactlyOnceWith(
      '/usr/bin/git',
      ['tag', '--points-at', 'HEAD'],
      { encoding: 'utf8' }
    )
    expect(appendOutput).not.toHaveBeenCalled()
  })

  test('uses the first stable tag in Git order with the exact history arguments', async () => {
    executeGit
      .mockReturnValueOnce('deployment-marker\n')
      .mockReturnValueOnce('2.0.0-beta.0\nv1.0.0\n9.0.0\n')
      .mockReturnValueOnce('Documentation update #none')

    await expect(import('./configure-publish-settings.js')).rejects.toThrow(
      'Cannot publish a prerelease: commit history since v1.0.0 contains #none without #major, #minor or #patch. CDP would reuse the stable ECR image tag. Add an intentional version-bump token or remove #none from the unreleased history before publishing.'
    )

    expect(executeGit.mock.calls).toEqual([
      ['/usr/bin/git', ['tag', '--points-at', 'HEAD'], { encoding: 'utf8' }],
      [
        '/usr/bin/git',
        ['tag', '--list', '--merged', 'HEAD', '--sort=-committerdate'],
        { encoding: 'utf8' }
      ],
      [
        '/usr/bin/git',
        ['log', 'v1.0.0..HEAD', '--format=%B'],
        { encoding: 'utf8' }
      ]
    ])
    expect(appendOutput).not.toHaveBeenCalled()
  })

  test('does not read history without a reachable stable tag', async () => {
    executeGit
      .mockReturnValueOnce('')
      .mockReturnValueOnce('deployment-marker\nv1.0.0-beta.0\n')

    await import('./configure-publish-settings.js')

    expect(executeGit).toHaveBeenCalledTimes(2)
    expect(appendOutput).toHaveBeenCalledExactlyOnceWith(
      outputFile,
      `prerelease=true\nprerelease-suffix=feature-fisb-139-upload${RUN_SUFFIX}\npush-dockerhub=false\n`
    )
  })

  test.each([1, 2, 3])(
    'propagates failure of Git call %s without writing outputs',
    async (failedCall) => {
      const error = new Error('Git inspection failed')
      for (let call = 1; call < failedCall; call++) {
        executeGit.mockReturnValueOnce(call === 1 ? '' : '1.0.0\n')
      }
      executeGit.mockImplementationOnce(() => {
        throw error
      })

      await expect(import('./configure-publish-settings.js')).rejects.toBe(
        error
      )

      expect(executeGit).toHaveBeenCalledTimes(failedCall)
      expect(appendOutput).not.toHaveBeenCalled()
    }
  )

  test('propagates output writing failures without retrying', async () => {
    const error = new Error('Output writing failed')
    vi.stubEnv('GITHUB_REF_NAME', 'main')
    appendOutput.mockImplementationOnce(() => {
      throw error
    })

    await expect(import('./configure-publish-settings.js')).rejects.toBe(error)

    expect(executeGit).not.toHaveBeenCalled()
    expect(appendOutput).toHaveBeenCalledTimes(1)
  })
})
