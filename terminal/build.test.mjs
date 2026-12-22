// node --test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { NARROW, WIDE, build, drawTerminal, fetchMerged, fit, linkTable, replaceRegion, rowText, titleToText, toProjects } from './build.mjs'

const glyphs = JSON.parse(readFileSync(new URL('glyphs.json', import.meta.url), 'utf8'))

// Made up on purpose: the real lists change every week, and the workflow runs these tests before it draws.
const content = {
  author: 'someone',
  command: 'ssh someone',
  tagline: ['One.', 'Two.', 'Three.'],
  maxRows: 16,
  buttons: [{ file: 'button.svg', label: 'Türkçe', detail: '@someone' }],
  changes: {
    'big/one#1': { text: 'Errors come back as JSON', short: 'Errors are JSON', language: 'PHP', open: ['  GET /', '- 404  text/html', '+ 404  application/json'] },
  },
  coauthored: [{ repo: 'mid/two', number: 7, mergedAt: '2026-11-23', text: 'Purge reports what is left', language: 'Python' }],
  collaborating: [{ repo: 'friend/app', text: 'Shows what an agent will run', language: 'Rust' }],
}
const pull = (repo, number, title, mergedAt = '2027-01-05') => ({ repo, number, title, mergedAt, language: 'C' })
const merged = {
  order: ['big/one', 'mid/two', 'small/three'],
  pulls: [pull('small/three', 3, 'fix(ui): keep the focus ring'), pull('big/one', 1, 'fix: json', '2026-11-20')],
}
const withPull = (...args) => ({ ...merged, pulls: [pull(...args), ...merged.pulls] })
const find = (projects, repo) => projects.find((project) => project.repo === repo)

test('a title loses its prefix and starts with a capital', () => {
  const titles = {
    'fix(iceberg): reject negative VersionAsOf in QueryForSnapshot': 'Reject negative VersionAsOf in QueryForSnapshot',
    '🐛 fix(cache): report environments that cannot be purged': 'Report environments that cannot be purged',
    '[svgLib] Clamp rounded rectangle radii': 'Clamp rounded rectangle radii',
    '(docs) document the config.toml options': 'Document the config.toml options',
    'feat!: drop Node 18': 'Drop Node 18',
    'Ch 21: preserve non-UTF-8 query bytes': 'Ch 21: preserve non-UTF-8 query bytes',
    'Fix env:add for unknown types': 'Fix env:add for unknown types',
    'docs:  ': 'Docs:',
  }
  for (const [title, text] of Object.entries(titles)) assert.equal(titleToText(title), text)
})

test('a long text is cut at a word, a long word anywhere', () => {
  assert.equal(fit('Preserve Linux mount path bytes', 31), 'Preserve Linux mount path bytes')
  assert.equal(fit('Preserve Linux mount path bytes', 27), 'Preserve Linux mount path…')
  assert.equal(fit('a'.repeat(50), 10), `${'a'.repeat(9)}…`)
})

test('projects keep the order of merged.json, written words come before titles', () => {
  const projects = toProjects(merged, content)
  assert.deepEqual(projects.map(({ repo }) => repo), ['big/one', 'mid/two', 'small/three'])
  assert.deepEqual(projects.map(({ shown }) => shown.text), ['Errors come back as JSON', 'Purge reports what is left', 'Keep the focus ring'])
  assert.deepEqual(projects.map(({ shown }) => shown.language), ['PHP', 'Python', 'C'])
})

test('a new pull request appears without an edit and is cut to fit', () => {
  const projects = toProjects(withPull('new/four', 4, 'fix(tr): Fix parsing of noon as it is formatted in the Turkish locale, in every width'), content)
  assert.equal(projects.at(-1).repo, 'new/four')
  for (const layout of [WIDE, NARROW]) {
    assert.match(rowText('new/four', projects.at(-1).shown, layout).words, /^Fix parsing of noon.*…$/)
    assert.match(drawTerminal(projects, content, glyphs, layout), /new\/four/)
  }
})

test('a second pull request in a project adds a link, not a row', () => {
  const projects = toProjects(withPull('big/one', 9, 'Another fix'), content)
  assert.equal(projects.length, 3)
  assert.equal(find(projects, 'big/one').shown.number, 1)
  assert.deepEqual(linkTable(projects).match(/big\/one\/pull\/\d/g), ['big/one/pull/9', 'big/one/pull/1'])
})

test('a written text that is too long is an error that says so', () => {
  const shown = { text: 'x'.repeat(80), written: true, language: 'Go' }
  assert.throws(() => rowText('a/b', shown, WIDE), /has 80 letters, terminal\.svg has room for 56/)
})

test('a long name loses the language, then the owner, then its end', () => {
  const shown = { text: 'Fix', language: 'Python' }
  assert.equal(rowText('mannietech15/system-design-mastery', shown, NARROW).tag, '')
  const { owner, name } = rowText('some-organisation/a-repository-with-a-name', shown, WIDE)
  assert.deepEqual([owner, name], ['', 'a-repository-with-a-name'])
  assert.equal(rowText(`a/${'b'.repeat(60)}`, shown, WIDE).name.length, 34)
})

test('the open row pushes the rest down, and without one nothing moves', () => {
  const height = (svg) => Number(svg.match(/viewBox="0 0 \d+ (\d+)"/)[1])
  const open = drawTerminal(toProjects(merged, content), content, glyphs, WIDE)
  const closed = drawTerminal(toProjects(merged, { ...content, changes: {} }), content, glyphs, WIDE)
  assert.equal(height(open) - height(closed), Math.round(3.4 * WIDE.line))
  assert.match(open, /class="bad"/)
  assert.doesNotMatch(closed, /class="(bad|band)"/)
})

test('rows over the limit are left out of the picture but not of the links', () => {
  const projects = toProjects(merged, content)
  assert.doesNotMatch(drawTerminal(projects, { ...content, maxRows: 2 }, glyphs, WIDE), /small\/three/)
  assert.match(linkTable(projects), /small\/three/)
})

test('no title can break the picture or the table', () => {
  const projects = toProjects(withPull('a/b', 1, 'Fix `x | y` in [z](http://e.vil) <img> 日本語 🎉 ế & "q"'), content)
  assert.doesNotMatch(drawTerminal(projects, content, glyphs, WIDE), /undefined|NaN|<img/)
  assert.ok(linkTable(projects).includes('[Fix \\`x \\| y\\` in \\[z\\](http://e.vil) \\<img\\> 日本語'))
})

test('only the marked parts of the README change', () => {
  const readme = 'top\n<!-- terminal:start -->\n<!-- terminal:end -->\nmiddle\n<!-- links:start, a note --><!-- links:end -->\nend\n'
  const files = build(merged, content, glyphs, readme)
  assert.deepEqual(Object.keys(files), ['assets/terminal.svg', 'assets/terminal-narrow.svg', 'assets/button.svg', 'README.md'])
  assert.match(files['README.md'], /^top\n<!-- terminal:start -->\n\n<p>[^]*<\/p>\n\n<!-- terminal:end -->\nmiddle\n<!-- links:start, a note -->\n\n\| Project [^]*\|\n\n<!-- links:end -->\nend\n$/)
  assert.equal(build(merged, content, glyphs, files['README.md'])['README.md'], files['README.md'])
  assert.throws(() => replaceRegion('no markers', 'links', ''), /README\.md needs/)
})

test('the pull requests are read from GitHub, page by page', async () => {
  const stars = { 'big/one': 900, 'mid/two': 50, 'small/three': 3 }
  const item = (repo, number) => ({
    repository_url: `https://api.github.com/repos/${repo}`, number, title: `Fix ${number}`,
    pull_request: { merged_at: `2027-01-0${number}T10:00:00Z` },
  })
  const pages = [[item('small/three', 1), item('big/one', 2)], [item('small/three', 3)]]
  const asked = []
  const result = await fetchMerged(content, async (path) => {
    asked.push(decodeURIComponent(path))
    const page = path.match(/&page=(\d)/)?.[1]
    if (page) return { total_count: 3, incomplete_results: false, items: pages[page - 1] }
    return { stargazers_count: stars[path.replace('/repos/', '')], language: 'Zig' }
  })
  assert.deepEqual(result.order, ['big/one', 'mid/two', 'small/three'])
  assert.deepEqual(result.pulls.map(({ number }) => number), [3, 2, 1])
  assert.deepEqual(result.pulls[0], { repo: 'small/three', number: 3, title: 'Fix 3', mergedAt: '2027-01-03', language: 'Zig' })
  assert.match(asked[0], /q=is:pr is:merged is:public author:someone -user:someone -repo:friend\/app&/)
})

test('a partial or empty answer from GitHub is a failure', async () => {
  const answer = (result) => fetchMerged(content, async () => result)
  await assert.rejects(answer({ total_count: 14, incomplete_results: true, items: [{}] }), /incomplete/)
  await assert.rejects(answer({ total_count: 0, incomplete_results: false, items: [] }), /incomplete/)
})
