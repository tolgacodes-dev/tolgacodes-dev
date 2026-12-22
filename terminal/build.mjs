// Draws the terminal on the profile, the link buttons and the list of links.
//
//   node terminal/build.mjs           draw from merged.json
//   node terminal/build.mjs --fetch   ask GitHub for the merged pull requests first
//
// content.json holds the words. A pull request that is not in it is shown with
// its own title, so a new one appears without an edit. There are no dependencies:
// letters are drawn as outlines from glyphs.json, so the pictures need no font.

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Sizes are in pixels, the rest in letters and rows. `shown` is the largest width on the page.
export const WIDE = {
  file: 'terminal.svg', narrow: false, width: 846, shown: 846, radius: 14,
  left: 19.8, top: 19, font: 14, line: 22, cols: 96, change: 36, bar: 8,
}
export const NARROW = {
  file: 'terminal-narrow.svg', narrow: true, width: 320, shown: 400, radius: 10,
  left: 12, top: 13, font: 12.3, line: 19, cols: 40, change: 2, bar: 4,
}

// [dark, light]. A viewer that knows no themes gets the dark one.
export const COLORS = {
  card: ['#0a111f', '#fdfbf8'],
  edge: ['#1d2738', '#dfe3e8'],
  band: ['#15203a', '#e6f4ee'],
  text: ['#f3f1ec', '#0a111f'],
  dim: ['#8f9bb0', '#586377'],
  good: ['#69f2c9', '#07694e'],
  bad: ['#ff9f8a', '#a83622'],
  mint: ['#69f2c9', '#2ed3a5'],
}

// TOLGA. Each mark is one letter wide and half a row high; M is the mint corner of the logo.
const WORDMARK = [
  'XXXXMM XXXXMM ..XX.. ..XX.. ..XX.. ..XX.. ..XX.. ..XX..',
  'XXXXXX XXXXXX XX..XX XX..XX XX..XX XX..XX XXXXXX XXXXXX',
  'XX... XX... XX... XX... XX... XX... XXXXX XXXXX',
  'XXXXXX XXXXXX XX.... XX.XXX XX.XXX XX..XX XXXXXX XXXXXX',
  'XXXXXX XXXXXX XX..XX XX..XX XXXXXX XXXXXX XX..XX XX..XX',
].map((letter) => letter.split(' '))

const round = (value) => String(Math.round(value * 100) / 100)
const length = (string) => [...string].length
const escapeXml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const escapeMarkdown = (s) => s.replace(/[\\`*_[\]<>|]/g, '\\$&')

// --- What the rows say -------------------------------------------------------

/** "🐛 fix(cache)!: report x" becomes "Report x" and "[Validator] Fix y" becomes "Fix y". */
export function titleToText(title) {
  const text = title
    .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, '')
    .replace(/^(?:\[[^\]]*\]|\([^)]*\))\s*/, '')
    .replace(/^[\w-]+(?:\([^)]*\))?!?:\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  return (text || title.trim()).replace(/^./u, (c) => c.toUpperCase())
}

/** Shortens at a word and marks the cut. */
export function fit(text, width) {
  if (length(text) <= width) return text
  const cut = [...text].slice(0, width - 1).join('')
  const space = cut.lastIndexOf(' ')
  return `${(space > width / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** One entry for every project, the biggest first, each with its pull requests, the newest first. */
export function toProjects(merged, content) {
  const pulls = [
    ...merged.pulls.map((pull) => ({ ...pull, ...content.changes[`${pull.repo}#${pull.number}`] })),
    ...content.coauthored.map((pull) => ({ ...pull, coauthored: true })),
  ].map((pull) => ({ ...pull, written: Boolean(pull.text), text: pull.text ?? titleToText(pull.title) }))

  const projects = new Map()
  for (const pull of pulls.sort((a, b) => b.mergedAt.localeCompare(a.mergedAt))) {
    projects.set(pull.repo, [...(projects.get(pull.repo) ?? []), pull])
  }
  const rank = (repo) => merged.order.indexOf(repo) + 1 || Infinity
  return [...projects]
    // The row shows the newest pull request that content.json has words for, else the newest.
    .map(([repo, pulls]) => ({ repo, pulls, shown: pulls.find((pull) => pull.written) ?? pulls[0] }))
    .sort((a, b) => rank(a.repo) - rank(b.repo) || a.repo.localeCompare(b.repo))
}

/** The words of one row, cut to the room they have. */
export function rowText(repo, { text, short, written, language }, { narrow, cols, change, file }) {
  let [owner, name] = repo.split('/')
  let tag = language ?? ''
  owner += '/'

  const words = (narrow && short) || text
  const room = narrow ? cols - change : cols - change - tag.length - 2
  if (written && length(words) > room) {
    throw new Error(`content.json: "${words}" (${repo}) has ${length(words)} letters, ${file} has room for ${room}`)
  }

  if (narrow && owner.length + name.length + 1 + tag.length > cols) tag = ''
  const nameRoom = narrow ? cols : change - 2
  if (owner.length + name.length > nameRoom) [owner, name] = ['', fit(name, nameRoom)]
  return { owner, name, tag, words: fit(words, room) }
}

// --- Drawing -----------------------------------------------------------------

/** A grid of letters. Each letter is outlined once in <defs> and placed with <use>. */
class Screen {
  outlines = new Map()

  constructor(glyphs, { left, top, font, line }) {
    Object.assign(this, { glyphs, left, top, font, line, cell: font * 0.6 })
  }

  x(col) { return this.left + col * this.cell }
  y(row) { return this.top + row * this.line }

  outline(letter, bold) {
    const set = this.glyphs[bold ? 'bold' : 'regular']
    const drawn = [letter, letter.normalize('NFKD')[0]].find((candidate) => set[candidate])
    if (!drawn) return null
    const id = (bold ? 'b' : 'r') + drawn.codePointAt(0).toString(16)
    if (!this.outlines.has(id)) {
      const scale = this.font / this.glyphs.unitsPerEm
      this.outlines.set(id, set[drawn].replace(/(-?\d+) (-?\d+)/g, (_, x, y) => `${round(x * scale)} ${round(-y * scale)}`))
    }
    return id
  }

  /** `typed` gives the second at which each letter appears. */
  text(col, row, string, color = 'text', { bold = false, typed } = {}) {
    if (!string) return ''
    const y = round(this.y(row) + this.line * 0.7)
    const letters = [...string].map((letter, i) => {
      const id = letter === ' ' ? null : this.outline(letter, bold)
      return id ? `<use href="#${id}" x="${round(this.x(col + i))}" y="${y}"${typed ? hidden(typed(i)) : ''}/>` : ''
    })
    return `<g class="${color}">${letters.join('')}</g>`
  }

  wordmark(row) {
    const marks = { X: '', M: '' }
    let col = 0
    for (const letter of WORDMARK) {
      letter.forEach((half, i) => {
        for (const { 0: run, index } of half.matchAll(/X+|M+/g)) {
          const width = round(run.length * this.cell)
          marks[run[0]] += `M${round(this.x(col + index))} ${round(this.y(row + i / 2))}h${width}v${round(this.line / 2)}h-${width}z`
        }
      })
      col += letter[0].length + 1
    }
    return `<g shape-rendering="crispEdges"><path class="text" d="${marks.X}"/><path class="mint" d="${marks.M}"/></g>`
  }
}

/** Keeps an element out of sight for the first `seconds`. Without animation it is simply there. */
const hidden = (seconds) => ` class="wait" style="animation-duration:${round(seconds)}s"`

function picture({ width, height, shown = width, radius, title, description, css = '', screen, body }) {
  const theme = (i) => Object.entries(COLORS)
    .map(([name, value]) => (name === 'edge' ? `.card{stroke:${value[i]}}` : `.${name}{fill:${value[i]}}`))
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${shown}" height="${round((height * shown) / width)}" role="img" aria-labelledby="t${description ? ' d' : ''}">
<title id="t">${escapeXml(title)}</title>${description ? `\n<desc id="d">${escapeXml(description)}</desc>` : ''}
<style>
${theme(0)}
@media (prefers-color-scheme:light){${theme(1)}}
${css}</style>
<defs>${[...screen.outlines].map(([id, d]) => `<path id="${id}" d="${d}"/>`).join('')}</defs>
<rect class="card" x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="${radius}"/>
${body}
</svg>
`
}

export function drawTerminal(projects, content, glyphs, layout) {
  const { narrow, width, cols, change } = layout
  const screen = new Screen(glyphs, layout)
  const lines = []
  const say = (...args) => lines.push(screen.text(...args))
  const project = (row, repo, pull) => {
    const { owner, name, tag, words } = rowText(repo, pull, layout)
    lines.push([
      screen.text(0, row, owner, 'dim'),
      screen.text(owner.length, row, name, 'text', { bold: true }),
      screen.text(cols - tag.length, row, tag, 'dim'),
      screen.text(change, narrow ? row + 1 : row, words),
    ].join(''))
  }

  let row = 2
  lines.push(screen.wordmark(row))
  content.tagline.forEach((words, i) => (narrow ? say(0, row + 4.9 + i, words) : say(change, row + 0.5 + i, words)))
  row += narrow ? 8.9 : 5.4
  say(0, row, `Merged into ${projects.length} projects`, 'dim')
  row += 1.25

  // The first project with `open` lines is drawn open, and everything after it moves down.
  const step = narrow ? 2.25 : 1
  const visible = projects.slice(0, content.maxRows)
  const openIndex = visible.findIndex(({ shown }) => shown.open)
  const open = visible[openIndex]?.shown.open ?? []
  const openRow = row + openIndex * step
  const openHeight = open.length && open.length + 0.4
  let below = Infinity
  visible.forEach(({ repo, shown }, i) => {
    project(row, repo, shown)
    row += step
    if (i !== openIndex) return
    row += openHeight
    below = lines.length
  })
  if (projects.length > visible.length) {
    say(0, row, `and ${projects.length - visible.length} more`, 'dim')
    row += 1
  }

  const gap = narrow ? 0.6 : 0.8
  row += gap
  say(0, row, 'Collaborating on', 'dim')
  row += 1.25
  for (const item of content.collaborating) {
    project(row, item.repo, { ...item, written: true })
    row += step
  }
  row += gap
  const last = narrow ? 'Tap to see every merged PR' : 'Click to see every merged PR on GitHub'
  const cursor = `<rect class="mint cursor" x="${round(screen.x(last.length + 1))}" y="${round(screen.y(row + 0.12))}" width="${round(screen.cell)}" height="${round(screen.line * 0.76)}"/>`
  const footer = screen.text(0, row, last, 'good') + cursor
  const height = Math.round(screen.y(row + 1) + layout.top)

  // The command is typed, the lines come in from the top, the row is selected and then opens.
  const typed = (i) => 0.15 + i * 0.045
  const start = typed(length(content.command)) + 0.25
  const drawn = start + lines.length * 0.04
  const opened = open.length ? drawn + 0.9 : drawn
  const show = (markup, seconds) => `<g${hidden(seconds)}>${markup}</g>`

  const rowHeight = narrow ? 2.1 : 1
  const selection = (rows) => {
    const at = `y="${round(screen.y(openRow))}" height="${round(rows * screen.line)}"`
    return `<rect class="band" x="${layout.bar}" width="${width - 2 * layout.bar}" ${at}/><rect class="mint" x="${layout.bar}" width="3" ${at}/>`
  }
  const openLines = open.map((words, i) => {
    const color = { '-': 'bad', '+': 'good' }[words[0]] ?? 'dim'
    return screen.text(change, openRow + rowHeight + 0.12 + i, words, color)
  })
  const appear = lines.map((markup, i) => show(markup, start + i * 0.04))

  return picture({
    ...layout, height, screen,
    title: content.command,
    description: `A terminal that lists the open source projects Tolga's work was merged into: ${visible.map(({ repo }) => repo).join(', ')}.`,
    css: `/* Temel hâl son karedir: animasyon oynatmayan görüntüleyici tam ekranı görür.
   Hareket 5 saniyeden kısa sürer ve durur (WCAG 2.2.2). */
.wait{animation:wait 1s steps(1,end)}
.shift{animation:shift ${round(opened)}s steps(1,end)}
.cursor{animation:blink .8s steps(1,end) 2 ${round(opened)}s}
@keyframes wait{from,to{opacity:0}}
@keyframes shift{from,to{transform:translateY(-${round(openHeight * screen.line)}px)}}
@keyframes blink{50%{opacity:0}}
@media (prefers-reduced-motion:reduce){.wait,.shift,.cursor{animation:none}}
`,
    body: [
      screen.text(0, 0, '$', 'good') + screen.text(2, 0, content.command, 'text', { typed }),
      ...(open.length ? [show(selection(rowHeight), drawn), show(selection(rowHeight + openHeight) + openLines.join(''), opened)] : []),
      ...appear.slice(0, below),
      `<g class="shift">${appear.slice(below).join('\n')}</g>`,
      show(footer, drawn),
    ].join('\n'),
  })
}

/** A link drawn as a small piece of the same terminal. */
export function drawButton({ label, detail = '' }, glyphs) {
  const screen = new Screen(glyphs, { left: 15, top: 9, font: 14, line: 22 })
  const body = screen.text(0, 0, label, 'text', { bold: true }) + screen.text(label.length + 1, 0, detail, 'dim')
  const title = `${label} ${detail}`.trim()
  return picture({ width: Math.round(30 + title.length * screen.cell), height: 40, radius: 10, title, screen, body })
}

// --- README ------------------------------------------------------------------

export function terminalMarkup(projects, content) {
  const query = encodeURIComponent(`is:pr is:merged author:${content.author}`)
  const alt = `A terminal after the command ${content.command}. It says: Tolga. ${content.tagline.join(' ')} ` +
    `Then it lists the ${projects.length} open source projects my work was merged into and what changed in each; ` +
    'the links below have the same list. Opens every merged pull request on GitHub.'
  // GitHub rewrites a source that names a color scheme, so the pictures carry both themes themselves.
  return `<p>
  <a href="https://github.com/search?q=${query}&amp;type=pullrequests">
    <picture>
      <source media="(max-width: 640px)" srcset="assets/${NARROW.file}">
      <source media="(min-width: 768px) and (max-width: 960px)" srcset="assets/${NARROW.file}">
      <img src="assets/${WIDE.file}" alt="${escapeXml(alt)}">
    </picture>
  </a>
</p>`
}

export function linkTable(projects) {
  const rows = projects.flatMap(({ repo, pulls }) => pulls.map(({ number, text, coauthored, language }) => [
    `[${escapeMarkdown(repo)}](https://github.com/${repo})`,
    `[${escapeMarkdown(text)}](https://github.com/${repo}/pull/${number})${coauthored ? ' (co-author)' : ''}`,
    escapeMarkdown(language ?? ''),
  ]))
  return [['Project', 'What changed', 'Language'], ['---', '---', '---'], ...rows]
    .map((cells) => `| ${cells.join(' | ')} |`)
    .join('\n')
}

/** Replaces what stands between <!-- name:start --> and <!-- name:end -->. */
export function replaceRegion(readme, name, body) {
  const region = new RegExp(`(<!-- ${name}:start[^>]*-->)[^]*?(<!-- ${name}:end -->)`)
  if (!region.test(readme)) throw new Error(`README.md needs <!-- ${name}:start --> and <!-- ${name}:end -->`)
  return readme.replace(region, (_, start, end) => `${start}\n\n${body}\n\n${end}`)
}

// --- GitHub ------------------------------------------------------------------

/** The author's merged pull requests in other people's public projects, and the projects by stars. */
export async function fetchMerged(content, request) {
  const skip = content.collaborating.map(({ repo }) => ` -repo:${repo}`).join('')
  const query = encodeURIComponent(`is:pr is:merged is:public author:${content.author} -user:${content.author}${skip}`)
  const items = []
  for (let page = 1, total = Infinity; items.length < total; page++) {
    const result = await request(`/search/issues?q=${query}&per_page=100&page=${page}`)
    // A partial answer would make rows disappear, so it counts as a failure.
    if (result.incomplete_results || !result.items.length) throw new Error('GitHub gave an incomplete list of pull requests')
    items.push(...result.items)
    total = result.total_count
  }

  const pulls = items.map(({ repository_url, number, title, pull_request }) => ({
    repo: repository_url.split('/repos/')[1], number, title, mergedAt: pull_request.merged_at.slice(0, 10),
  }))
  const names = [...new Set([...pulls, ...content.coauthored].map(({ repo }) => repo))]
  const about = new Map(await Promise.all(names.map(async (repo) => [repo, await request(`/repos/${repo}`)])))
  return {
    order: names.sort((a, b) => about.get(b).stargazers_count - about.get(a).stargazers_count),
    pulls: pulls
      .map((pull) => ({ ...pull, language: about.get(pull.repo).language }))
      .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt) || a.repo.localeCompare(b.repo) || b.number - a.number),
  }
}

async function github(path) {
  const token = process.env.GITHUB_TOKEN
  const response = await fetch(`https://api.github.com${path}`, {
    headers: { accept: 'application/vnd.github+json', ...(token && { authorization: `Bearer ${token}` }) },
  })
  if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${path}`)
  return response.json()
}

// --- Run ---------------------------------------------------------------------

/** Everything the profile shows, by file name. */
export function build(merged, content, glyphs, readme) {
  const projects = toProjects(merged, content)
  return Object.fromEntries([
    ...[WIDE, NARROW].map((layout) => [`assets/${layout.file}`, drawTerminal(projects, content, glyphs, layout)]),
    ...content.buttons.map((button) => [`assets/${button.file}`, drawButton(button, glyphs)]),
    ['README.md', replaceRegion(replaceRegion(readme, 'terminal', terminalMarkup(projects, content)), 'links', linkTable(projects))],
  ])
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = (name) => new URL(`../${name}`, import.meta.url)
  const json = (name) => JSON.parse(readFileSync(file(name), 'utf8'))
  const content = json('terminal/content.json')
  const files = {}
  const fresh = process.argv.includes('--fetch')
  const merged = fresh ? await fetchMerged(content, github) : json('terminal/merged.json')
  if (fresh) files['terminal/merged.json'] = `${JSON.stringify(merged, null, 2)}\n`

  const known = merged.pulls.map(({ repo, number }) => `${repo}#${number}`)
  const unknown = Object.keys(content.changes).filter((key) => !known.includes(key))
  if (unknown.length) console.warn(`content.json has words for pull requests that are not merged: ${unknown.join(', ')}`)

  // Nothing is written until everything is ready, so a failure leaves the profile as it was.
  Object.assign(files, build(merged, content, json('terminal/glyphs.json'), readFileSync(file('README.md'), 'utf8')))
  for (const [name, text] of Object.entries(files)) writeFileSync(file(name), text)
  console.log(`Wrote ${Object.keys(files).join(', ')}`)
}
