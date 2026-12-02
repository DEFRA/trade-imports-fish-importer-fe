import {
  findBlockingCriticalAdvisories,
  runNpmAudit
} from './security-audit.js'

const ALLOWED_URL = 'https://github.com/advisories/GHSA-ghv9-86vm-4v8m'

const SEVERITIES = ['info', 'low', 'moderate', 'high', 'critical']

const summaryFor = (vulnerabilities) => {
  const summary = Object.fromEntries(SEVERITIES.map((level) => [level, 0]))
  for (const { severity } of Object.values(vulnerabilities)) {
    summary[severity] += 1
  }
  summary.total = Object.keys(vulnerabilities).length
  return summary
}

const auditReport = (
  vulnerabilities,
  summary = summaryFor(vulnerabilities)
) => ({
  auditReportVersion: 2,
  vulnerabilities,
  metadata: { vulnerabilities: summary }
})

describe('Security audit', () => {
  test('ignores the temporarily allowed critical advisory', () => {
    const audit = auditReport({
      'cross-spawn': {
        severity: 'critical',
        via: [
          {
            name: 'cross-spawn',
            severity: 'critical',
            title: 'Allowed cross-spawn advisory',
            url: 'https://github.com/advisories/GHSA-ghv9-86vm-4v8m'
          }
        ]
      }
    })

    expect(findBlockingCriticalAdvisories(audit)).toEqual([])
  })

  test('still blocks a different critical advisory, even for cross-spawn', () => {
    const audit = auditReport({
      'cross-spawn': {
        severity: 'critical',
        via: [
          {
            name: 'cross-spawn',
            severity: 'critical',
            title: 'Allowed cross-spawn advisory',
            url: 'https://github.com/advisories/GHSA-ghv9-86vm-4v8m'
          },
          {
            name: 'cross-spawn',
            severity: 'critical',
            title: 'Another critical advisory',
            url: 'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz'
          },
          'another-dependency'
        ]
      },
      'another-dependency': {
        severity: 'moderate',
        via: [
          {
            name: 'another-dependency',
            severity: 'moderate',
            title: 'Moderate advisory',
            url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc'
          }
        ]
      }
    })

    expect(findBlockingCriticalAdvisories(audit)).toEqual([
      'cross-spawn: Another critical advisory (https://github.com/advisories/GHSA-xxxx-yyyy-zzzz)'
    ])
  })

  test.each(['high', 'moderate'])('does not block a %s finding', (severity) => {
    const audit = auditReport({
      dependency: {
        severity,
        via: [
          {
            name: 'dependency',
            severity,
            title: 'Non-critical advisory',
            url: 'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz'
          }
        ]
      }
    })

    expect(findBlockingCriticalAdvisories(audit)).toEqual([])
  })

  test('passes a valid dependency chain that leads only to the allowed advisory', () => {
    const audit = auditReport({
      'parent-tool': {
        severity: 'critical',
        via: ['cross-spawn']
      },
      'cross-spawn': {
        severity: 'critical',
        via: [
          {
            name: 'cross-spawn',
            severity: 'critical',
            title: 'Allowed cross-spawn advisory',
            url: ALLOWED_URL
          }
        ]
      }
    })

    expect(findBlockingCriticalAdvisories(audit)).toEqual([])
  })

  test('blocks an empty or incomplete audit report', () => {
    expect(findBlockingCriticalAdvisories({})).toEqual([
      'Unexpected npm audit report: expected auditReportVersion 2 with vulnerabilities'
    ])
  })

  test('blocks a critical finding whose dependency chain is missing', () => {
    const audit = auditReport({
      'parent-tool': {
        severity: 'critical',
        via: ['missing-dependency']
      }
    })

    expect(findBlockingCriticalAdvisories(audit)).toEqual([
      'parent-tool: refers to missing-dependency, which is not in the audit report',
      'parent-tool: critical finding has no critical advisory in its dependency chain'
    ])
  })

  test.each([
    ['null', null],
    ['an array', []],
    ['a string', 'vulnerabilities']
  ])(
    'blocks a report whose vulnerabilities are %s',
    (_label, vulnerabilities) => {
      expect(
        findBlockingCriticalAdvisories({
          auditReportVersion: 2,
          vulnerabilities
        })
      ).toEqual([
        'Unexpected npm audit report: expected auditReportVersion 2 with vulnerabilities'
      ])
    }
  )

  test('blocks a critical finding whose via lists only dependencies without an allowed critical advisory', () => {
    const audit = auditReport({
      'parent-tool': {
        severity: 'critical',
        via: ['child-tool']
      },
      'child-tool': {
        severity: 'high',
        via: [
          {
            name: 'child-tool',
            severity: 'high',
            title: 'High advisory',
            url: 'https://github.com/advisories/GHSA-dddd-eeee-ffff'
          }
        ]
      }
    })

    expect(findBlockingCriticalAdvisories(audit)).toEqual([
      'parent-tool: critical finding has no critical advisory in its dependency chain'
    ])
  })

  test('passes a complete report with no findings', () => {
    expect(findBlockingCriticalAdvisories(auditReport({}))).toEqual([])
  })

  test('blocks a summary that declares a critical finding with no entries', () => {
    const audit = auditReport({}, { ...summaryFor({}), critical: 1, total: 1 })

    expect(findBlockingCriticalAdvisories(audit)).toEqual([
      'Audit summary does not match the vulnerabilities: critical is 1 but 0 found',
      'Audit summary does not match the vulnerabilities: total is 1 but 0 found'
    ])
  })

  test.each([
    ['missing metadata', { auditReportVersion: 2, vulnerabilities: {} }],
    [
      'missing summary counts',
      { auditReportVersion: 2, vulnerabilities: {}, metadata: {} }
    ],
    [
      'a missing severity count',
      {
        auditReportVersion: 2,
        vulnerabilities: {},
        metadata: {
          vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, total: 0 }
        }
      }
    ],
    [
      'a count that is not a non-negative integer',
      auditReport({}, { ...summaryFor({}), critical: -1 })
    ],
    [
      'a count given as a string',
      auditReport({}, { ...summaryFor({}), total: '0' })
    ]
  ])('blocks a report with %s', (_label, audit) => {
    expect(findBlockingCriticalAdvisories(audit)).toEqual([
      'Unexpected npm audit report: expected metadata.vulnerabilities with a count for each severity and total'
    ])
  })

  test('blocks an allowed finding when the summary disagrees with the entries', () => {
    const vulnerabilities = {
      'cross-spawn': {
        severity: 'critical',
        via: [
          {
            name: 'cross-spawn',
            severity: 'critical',
            title: 'Allowed cross-spawn advisory',
            url: ALLOWED_URL
          }
        ]
      }
    }
    const audit = auditReport(vulnerabilities, {
      ...summaryFor(vulnerabilities),
      critical: 2,
      total: 2
    })

    expect(findBlockingCriticalAdvisories(audit)).toEqual([
      'Audit summary does not match the vulnerabilities: critical is 2 but 1 found',
      'Audit summary does not match the vulnerabilities: total is 2 but 1 found'
    ])
  })

  test.each([
    ['null', null],
    ['missing its via list', { severity: 'high' }],
    ['an empty via list', { severity: 'high', via: [] }],
    [
      'an unrecognised severity',
      {
        severity: 'CRITICAL',
        via: [
          {
            name: 'dependency',
            severity: 'high',
            title: 'High advisory',
            url: 'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz'
          }
        ]
      }
    ]
  ])('reports a package entry that is %s', (_label, entry) => {
    const audit = auditReport(
      { dependency: entry },
      { ...summaryFor({}), high: 1, total: 1 }
    )

    expect(findBlockingCriticalAdvisories(audit)).toEqual([
      'dependency: unexpected entry in the audit report'
    ])
  })

  test.each([
    ['an unrecognised severity', { severity: 'CRITICAL', url: ALLOWED_URL }],
    [
      'the summary key total as its severity',
      { severity: 'total', url: ALLOWED_URL }
    ],
    [
      'a URL that is not absolute',
      { severity: 'high', url: 'GHSA-ghv9-86vm-4v8m' }
    ],
    [
      'a URL that is not HTTP(S)',
      { severity: 'high', url: 'javascript:alert(1)' }
    ]
  ])('reports an advisory with %s', (_label, advisory) => {
    const audit = auditReport({
      dependency: {
        severity: 'high',
        via: [{ name: 'dependency', title: 'Advisory', ...advisory }]
      }
    })

    expect(findBlockingCriticalAdvisories(audit)).toEqual([
      'dependency: unexpected advisory in the audit report'
    ])
  })
})

describe('Running npm audit', () => {
  const REPORT = '{"auditReportVersion":2}'

  const failingWith = (properties) => () => {
    throw Object.assign(new Error('Command failed: npm audit --json'), {
      stdout: REPORT,
      ...properties
    })
  }

  test('returns the report when npm audit exits cleanly', () => {
    expect(runNpmAudit(() => REPORT)).toBe(REPORT)
  })

  test('returns the report when npm audit exits with its findings status', () => {
    expect(runNpmAudit(failingWith({ status: 1, signal: null }))).toBe(REPORT)
  })

  test.each([
    ['is killed by a signal', { status: null, signal: 'SIGTERM' }],
    [
      'exceeds the output buffer',
      { status: null, signal: 'SIGTERM', code: 'ENOBUFS' }
    ],
    ['cannot be started', { status: null, signal: null, code: 'ENOENT' }],
    ['exits with an unexpected status', { status: 2, signal: null }]
  ])('fails when npm audit %s, even with output', (_label, properties) => {
    expect(() => runNpmAudit(failingWith(properties))).toThrow(
      'Command failed: npm audit --json'
    )
  })
})
