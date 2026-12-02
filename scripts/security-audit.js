import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

// Remove once cross-spawn is updated after the 7-day min-release-age window (around 5 Dec 2026).
const ALLOWED_ADVISORIES = new Set([
  'https://github.com/advisories/GHSA-ghv9-86vm-4v8m'
])

// npm audit exits with status 1 when it finds vulnerabilities but still prints the
// report. Any other failure (a signal, spawn error or output-buffer overflow) means
// the audit did not complete, even if some output was captured.
const NPM_AUDIT_FINDINGS_STATUS = 1

export const runNpmAudit = (exec = execFileSync) => {
  try {
    return exec('npm', ['audit', '--json'], {
      encoding: 'utf8',
      shell: process.platform === 'win32'
    })
  } catch (error) {
    const completedWithFindings =
      error.status === NPM_AUDIT_FINDINGS_STATUS &&
      !error.signal &&
      !error.code &&
      typeof error.stdout === 'string'
    if (completedWithFindings) {
      return error.stdout
    }
    throw error
  }
}

const isPlainObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const SEVERITIES = new Set(['info', 'low', 'moderate', 'high', 'critical'])
const SUMMARY_KEYS = [...SEVERITIES, 'total']

const isHttpUrl = (value) => {
  if (typeof value !== 'string') {
    return false
  }
  try {
    const { protocol } = new URL(value)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

const isAdvisory = (entry) =>
  isPlainObject(entry) && SEVERITIES.has(entry.severity) && isHttpUrl(entry.url)

const isPackageEntry = (vulnerability) =>
  isPlainObject(vulnerability) &&
  SEVERITIES.has(vulnerability.severity) &&
  Array.isArray(vulnerability.via) &&
  vulnerability.via.length > 0

const isValidSummary = (summary) =>
  isPlainObject(summary) &&
  SUMMARY_KEYS.every(
    (key) => Number.isInteger(summary[key]) && summary[key] >= 0
  )

// npm's summary counts and its per-package entries must agree, so a report that
// declares findings without describing them cannot pass.
const findSummaryMismatches = (vulnerabilities, summary) => {
  const found = Object.fromEntries(SUMMARY_KEYS.map((key) => [key, 0]))
  for (const { severity } of Object.values(vulnerabilities)) {
    found[severity] += 1
  }
  found.total = Object.keys(vulnerabilities).length

  return SUMMARY_KEYS.filter((key) => summary[key] !== found[key]).map(
    (key) =>
      `Audit summary does not match the vulnerabilities: ${key} is ${summary[key]} but ${found[key]} found`
  )
}

const hasCriticalAdvisoryInChain = (vulnerabilities, name, visited) => {
  if (visited.has(name) || !isPlainObject(vulnerabilities[name])) {
    return false
  }
  visited.add(name)

  const { via } = vulnerabilities[name]
  return (
    Array.isArray(via) &&
    via.some((entry) =>
      typeof entry === 'string'
        ? hasCriticalAdvisoryInChain(vulnerabilities, entry, visited)
        : isAdvisory(entry) && entry.severity === 'critical'
    )
  )
}

// Anything incomplete or unexpected is reported as blocking, so the audit fails safe.
export const findBlockingCriticalAdvisories = (audit) => {
  if (
    !isPlainObject(audit) ||
    audit.auditReportVersion !== 2 ||
    !isPlainObject(audit.vulnerabilities)
  ) {
    return [
      'Unexpected npm audit report: expected auditReportVersion 2 with vulnerabilities'
    ]
  }

  const summary = audit.metadata?.vulnerabilities
  if (!isValidSummary(summary)) {
    return [
      'Unexpected npm audit report: expected metadata.vulnerabilities with a count for each severity and total'
    ]
  }

  const { vulnerabilities } = audit
  const malformed = Object.keys(vulnerabilities).filter(
    (name) => !isPackageEntry(vulnerabilities[name])
  )
  if (malformed.length > 0) {
    return malformed.map(
      (name) => `${name}: unexpected entry in the audit report`
    )
  }

  const blocking = new Set(findSummaryMismatches(vulnerabilities, summary))

  for (const [name, vulnerability] of Object.entries(vulnerabilities)) {
    for (const entry of vulnerability.via) {
      if (typeof entry === 'string') {
        if (!isPlainObject(vulnerabilities[entry])) {
          blocking.add(
            `${name}: refers to ${entry}, which is not in the audit report`
          )
        }
      } else if (!isAdvisory(entry)) {
        blocking.add(`${name}: unexpected advisory in the audit report`)
      } else if (
        entry.severity === 'critical' &&
        !ALLOWED_ADVISORIES.has(entry.url)
      ) {
        blocking.add(`${entry.name ?? name}: ${entry.title} (${entry.url})`)
      }
    }

    if (
      vulnerability.severity === 'critical' &&
      !hasCriticalAdvisoryInChain(vulnerabilities, name, new Set())
    ) {
      blocking.add(
        `${name}: critical finding has no critical advisory in its dependency chain`
      )
    }
  }

  return [...blocking]
}

const main = () => {
  const audit = JSON.parse(runNpmAudit())
  if (audit.error) {
    console.error(
      `npm audit failed: ${audit.error.summary ?? audit.error.code}`
    )
    process.exitCode = 1
    return
  }

  const blocking = findBlockingCriticalAdvisories(audit)
  if (blocking.length > 0) {
    console.error('Critical vulnerabilities found:')
    blocking.forEach((advisory) => console.error(`- ${advisory}`))
    process.exitCode = 1
    return
  }

  console.log('No unallowed critical vulnerabilities found.')
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main()
}
