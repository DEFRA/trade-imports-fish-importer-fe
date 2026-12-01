import { findBlockingCriticalAdvisories } from './security-audit.js'

const ALLOWED_URL = 'https://github.com/advisories/GHSA-ghv9-86vm-4v8m'

const auditReport = (vulnerabilities) => ({
  auditReportVersion: 2,
  vulnerabilities,
  metadata: { vulnerabilities: {} }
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
})
