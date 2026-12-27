#!/usr/bin/env node
/**
 * Read-only snapshot: is every platform on the latest main?
 * Usage: npm run ship:status
 */
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

function sh(cmd) {
  try {
    return execSync(cmd, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (err) {
    const stderr = err && typeof err === 'object' && 'stderr' in err ? String(err.stderr || '') : ''
    return stderr.trim() || `(failed: ${cmd})`
  }
}

function iosVersions() {
  const pbx = readFileSync(path.join(root, 'ios/BINO.xcodeproj/project.pbxproj'), 'utf8')
  const marketing = [...pbx.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map((m) => m[1])
  const build = [...pbx.matchAll(/CURRENT_PROJECT_VERSION = ([^;]+);/g)].map((m) => m[1])
  return {
    marketing: [...new Set(marketing)].join(','),
    build: [...new Set(build)].join(','),
  }
}

async function head(url, ua) {
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'manual',
    headers: ua ? { 'user-agent': ua } : undefined,
  })
  return {
    status: res.status,
    location: res.headers.get('location') || '',
  }
}

const originMain = sh('git rev-parse --short origin/main')
const headSha = sh('git rev-parse --short HEAD')
const stagingBehind = sh('git rev-list --count origin/staging..origin/main')
const ios = iosVersions()
const openPrs = sh('gh pr list --state open --limit 20 --json number,title,headRefName --jq ".[] | \\"#\\(.number) \\(.headRefName) — \\(.title)\\""')

const safariHome = await head('https://bino.casa/')
const iosHome = await head('https://bino.casa/', 'Mozilla/5.0 BinoIOS/1.0')
const login = await head('https://bino.casa/login')
const bamakorLogin = await head('https://bamakor.vercel.app/login')

const iosOpensProduct =
  iosHome.status >= 300 && iosHome.status < 400 && /\/login|\/dashboard/.test(iosHome.location)

const lines = [
  'BINO ship:status (read-only)',
  `git HEAD          ${headSha}`,
  `origin/main       ${originMain}`,
  `staging behind    ${stagingBehind} commits vs origin/main`,
  `iOS project       ${ios.marketing} (${ios.build})`,
  `bino.casa/        Safari ${safariHome.status}  iOS-shell ${iosHome.status} ${iosHome.location}`.trim(),
  `bino.casa/login   ${login.status}`,
  `bamakor /login    ${bamakorLogin.status} ${bamakorLogin.location}`.trim(),
  `iOS opens product ${iosOpensProduct ? 'yes' : 'NO — TestFlight still sees marketing until web deploy'}`,
  '',
  'Open PRs (not on main until merged):',
  openPrs || '(none)',
  '',
  'Platforms: web+PWA = Vercel production from main; iOS TestFlight = WKWebView of bino.casa + native shell; Android = none.',
]

console.log(lines.join('\n'))
if (!iosOpensProduct) process.exitCode = 2
