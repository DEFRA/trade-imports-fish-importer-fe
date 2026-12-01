import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

// Remove once cross-spawn is updated after the 7-day min-release-age window (around 5 Dec 2026).
const ALLOWED_ADVISORIES = new Set([
  'https://github.com/advisories/GHSA-ghv9-86vm-4v8m'
])

const runNpmAudit = () => {
  try {
    return execFileSync('npm', ['audit', '--json'], {
      encoding: 'utf8',
      shell: process.platform === 'win32'
    })
  } catch (error) {
    // npm audit exits non-zero when it finds vulnerabilities but still prints the report.
    if (error.stdout) {
      return error.stdout
    }
    throw error
  }
}

const isPlainObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isAdvisory = (entry) =>
  isPlainObject(entry) &&
  typeof entry.severity === 'string' &&
  typeof entry.url === 'string'

const SUMMARY_KEYS = ['info', 'low', 'moderate', 'high', 'critical', 'total']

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
    if (Object.hasOwn(found, severity) && severity !== 'total') {
      found[severity] += 1
    }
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
  const blocking = new Set(findSummaryMismatches(vulnerabilities, summary))

  for (const [name, vulnerability] of Object.entries(vulnerabilities)) {
    if (
      !isPlainObject(vulnerability) ||
      typeof vulnerability.severity !== 'string' ||
      !Array.isArray(vulnerability.via)
    ) {
      blocking.add(`${name}: unexpected entry in the audit report`)
      continue
    }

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
