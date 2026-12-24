/** Writes STATUS.md from src/content/topics.json, the same list the app's topic menu uses. */
import { readFileSync, writeFileSync } from 'node:fs'

interface Item { title: string; status: string }
interface Topic extends Item { sections: Item[]; todo: string[] }
const mark: Record<string, string> = { built: '✅ Built', 'in progress': '🟡 In progress', planned: '⬜ Planned' }

export function statusPage(topics: Topic[]): string {
  const built = (t: Topic) => t.sections.filter((s) => s.status === 'built').length
  const lines = ['# Status', '', 'One topic at a time. To change this page, edit `src/content/topics.json` and run `npm run status`.', '', '| Topic | Status | Sections built |', '|---|---|---|']
  topics.forEach((t, i) => lines.push(`| ${i + 1}. ${t.title} | ${mark[t.status]} | ${built(t)} of ${t.sections.length} |`))
  topics.forEach((t, i) => {
    lines.push('', `## ${i + 1}. ${t.title}`, '', ...t.sections.map((s) => `- ${mark[s.status]}: ${s.title}`))
    if (t.todo.length) lines.push('', 'Still to do:', '', ...t.todo.map((x) => `- [ ] ${x}`))
  })
  return lines.join('\n') + '\n'
}

if (import.meta.main) {
  const root = new URL('../', import.meta.url)
  writeFileSync(new URL('STATUS.md', root), statusPage(JSON.parse(readFileSync(new URL('src/content/topics.json', root), 'utf8')).topics))
  console.log('STATUS.md written')
}
