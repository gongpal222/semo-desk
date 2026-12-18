// semo-desk — 입력창 위 작업대 서랍
//
// 한 모드에 묶은 것:
//  1. push 지킴이: git push 가 보호 가지(설정, 기본 main·master)로 가거나 덮어 올리기(--force)면 실행 전에 묻는다.
//  2. 상태 줄: 지금 작업 폴더와 가지(설정하면 하위 폴더 가지도).
//  3. 값 모으기: 일감(Jira 또는 GitHub 이슈, 5분마다)·현황판 표 파일(30초마다)·플랜 사용량과 컴퓨터 자원(30초마다,
//     자원 읽기 스크립트는 disk-band, 윈도우만).
//     토큰: 응답마다 모델별 토큰을 더하고(turn.step), 대화창·예상 비용·캐시는 답이 끝날 때와 토큰 칸을 열 때 읽는다.
//  4. 입력창 위 서랍: 접으면 한 줄([▲] 목록 숫자 + 토큰·리소스), 펼치면 목록 → 줄 누르면 상세와 'Claude에게' 단추.
//     맨 아래는 빠른 말 단추. 단추는 모두 입력창에 글만 채운다(보내기는 사람이).
//  5. 설정: 설치한 사람마다 다르다 — 모드 저장소($.store)에 두고, Claude 가 부르는 설정 도구(desk_config_get/set)로 고친다.
//     처음 깔면 일감·현황판·빠른 말이 비어 있고, 서랍의 [일감 연결]·[내 대화로 빠른 말 만들기] 단추가 Claude 에게 설정을 맡긴다.
//
// 모드는 DOM·Node 가 없는 따로 된 환경에서 돈다 — 파일·명령·MCP 는 모두 $ 로만 닿는다.

import { atom, read, update } from 'claude-code'
import type { BoxProps, Color, EngineInterface, Register, RenderChildren } from 'claude-code'

import type { Board, DeskConfig, Meters, TaskDetail, TaskItem, Tasks, TokenCounts, TokenTally, TokenView } from '../types'

/** Jira 한 번에 받는 건수 — 크면 MCP 응답이 길이 상한을 넘어 JSON 대신 "Error: …" 글이 온다(담당자 칸까지 받아 한 건 3천 자쯤) */
const JIRA_PAGE = 6
/** 한 목록에서 넘기는 쪽 수 상한(6×16 = 96건) */
const JIRA_MAX_PAGES = 16
/** GitHub 한 목록에서 받는 건수 */
const GITHUB_LIMIT = 60
/** 상세에 보여 줄 설명 글자 수 상한 */
const DESC_MAX = 8000
/** 목록 한 줄 제목 글자 수 — 입력창 폭에서 한 줄에 마감·꼬리표까지 들게 */
const ROW_TITLE_MAX = 60
/** 서랍 목록에서 처음 보이는 줄 수 — 넘으면 [모두 보기] */
const LIST_SHOW = 6
/** 모드 저장소($.store)에서 설정을 두는 이름 */
const STORE_KEY = 'config'

/** 처음 깔았을 때 설정 — 우리 회사·이 PC 에 묶인 값은 하나도 없다 */
export const DEFAULT_CONFIG: DeskConfig = {
  version: 1,
  tasks: null,
  board: null,
  quick: { groups: [], actions: [] },
  guard: { protectedBranches: ['main', 'master'], protectedNote: '', askNoBranch: false },
  offPaths: [],
  watch: null,
}

// shape 꼬리표: 값의 꼴을 바꾸면 올려서, 옛 판이 저장한 값을 버리게 한다(다시 불러도 상태는 남음).
const config = atom({ plugin: 'semo-desk', key: 'config' } as const, null, { shape: 'config-1' })
const board = atom({ plugin: 'semo-desk', key: 'board' } as const, null, { shape: 'board-3' })
const tasks = atom({ plugin: 'semo-desk', key: 'tasks' } as const, null, { shape: 'tasks-1' })
/** 상세 화면에 띄운 것(없으면 목록) */
const selected = atom({ plugin: 'semo-desk', key: 'selected' } as const, null, { shape: 'sel-2' })
/** 상세용으로 따로 불러온 일감 설명 */
const detail = atom({ plugin: 'semo-desk', key: 'detail' } as const, null, { shape: 'detail-2' })
/** 계기판: 플랜 사용량·컴퓨터 자원(30초마다, 답이 끝날 때마다) */
const meters = atom({ plugin: 'semo-desk', key: 'meters' } as const, null, { shape: 'meters-2' })
/** 토큰: 응답마다 더한 모델별 토큰(세션 동안) · 대화창·비용·캐시(답이 끝날 때·토큰 칸을 열 때) */
const tally = atom({ plugin: 'semo-desk', key: 'tally' } as const, null, { shape: 'tally-1' })
const tokenView = atom({ plugin: 'semo-desk', key: 'tokenView' } as const, null, { shape: 'tview-1' })
/** 서랍: 빠른 말 갈래(탭) · 펼쳤는지 · 펼친 구역(p·r 목록 / s 현황판 / m 리소스) · [모두 보기] 한 구역 */
const bandTab = atom({ plugin: 'semo-desk', key: 'bandTab' } as const, '', { shape: 'tab-2' })
const bandOpen = atom({ plugin: 'semo-desk', key: 'bandOpen' } as const, false, { shape: 'open-2' })
const drawerTab = atom({ plugin: 'semo-desk', key: 'drawerTab' } as const, 'p', { shape: 'dtab-1' })
const showAll = atom({ plugin: 'semo-desk', key: 'showAll' } as const, {}, { shape: 'all-1' })

// ───────────────────────── 0. 설정 읽기·검사 ─────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : null)

/**
 * 설정 하나를 검사해 고친 꼴로 돌려준다. 틀린 칸은 버리고 그 까닭을 errors 에 담는다
 * (설정 도구가 Claude 에게 그대로 알려 준다). 빠진 칸은 기본값.
 */
export function normalizeConfig(raw: unknown): { config: DeskConfig; errors: string[] } {
  const errors: string[] = []
  const c: DeskConfig = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as DeskConfig
  if (!isObj(raw)) return { config: c, errors: raw === undefined || raw === null ? [] : ['설정은 객체여야 해요.'] }

  // 일감
  if (raw.tasks === null) c.tasks = null
  else if (isObj(raw.tasks)) {
    const t = raw.tasks
    const source = t.source === 'jira' || t.source === 'github' ? t.source : null
    const lists = (Array.isArray(t.lists) ? t.lists : [])
      .filter(isObj)
      .map(l => ({ label: str(l.label, 12), query: str(l.query, 1000), sortByDue: l.sortByDue === true }))
      .filter((l): l is { label: string; query: string; sortByDue: boolean } => !!l.label && !!l.query)
      .slice(0, 2)
    if (!source) errors.push("tasks.source 는 'jira' 나 'github' 여야 해요.")
    else if (lists.length === 0) errors.push('tasks.lists 에 label·query 가 있는 목록이 1~2개 있어야 해요.')
    else if (source === 'jira' && !(isObj(t.jira) && str(t.jira.site, 200))) errors.push("Jira 는 tasks.jira.site(예: 'acme.atlassian.net')가 있어야 해요.")
    else {
      c.tasks = { source, lists }
      if (source === 'jira' && isObj(t.jira)) {
        const server = str(t.jira.server, 200)
        c.tasks.jira = { site: (str(t.jira.site, 200) ?? '').replace(/^https?:\/\//, '').replace(/\/.*$/, ''), ...(server ? { server } : {}) }
      }
      if (source === 'github') {
        const repo = isObj(t.github) ? str(t.github.repo, 200) : null
        if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) errors.push("tasks.github.repo 는 'owner/name' 꼴이어야 해요.")
        c.tasks.github = repo && /^[\w.-]+\/[\w.-]+$/.test(repo) ? { repo } : {}
      }
    }
  }

  // 현황판
  if (raw.board === null) c.board = null
  else if (isObj(raw.board)) {
    const file = str(raw.board.file, 200)
    if (!file || /[\\/]/.test(file)) errors.push("board.file 은 폴더 없는 파일 이름이어야 해요(예: 'BOARD.md').")
    else c.board = { file, label: str(raw.board.label, 12) ?? '현황판' }
  }

  // 빠른 말
  if (isObj(raw.quick)) {
    const groups = (Array.isArray(raw.quick.groups) ? raw.quick.groups : [])
      .filter(isObj)
      .map(g => ({ key: str(g.key, 24), label: str(g.label, 12) }))
      .filter((g): g is { key: string; label: string } => !!g.key && !!g.label)
      .slice(0, 4)
    const keys = new Set(groups.map(g => g.key))
    const actions = (Array.isArray(raw.quick.actions) ? raw.quick.actions : [])
      .filter(isObj)
      .map(a => ({ group: str(a.group, 24), key: str(a.key, 24), label: str(a.label, 16), text: typeof a.text === 'string' ? a.text.slice(0, 2000) : null }))
      .filter((a): a is { group: string; key: string; label: string; text: string } => !!a.group && !!a.key && !!a.label && !!a.text && keys.has(a.group))
      .slice(0, 24)
    const dropped = (Array.isArray(raw.quick.actions) ? raw.quick.actions.length : 0) - actions.length
    if (dropped > 0) errors.push(`빠른 말 ${dropped}개를 뺐어요(group 이 groups 에 없거나 key·label·text 가 빔, 또는 24개 넘음).`)
    c.quick = { groups, actions }
  }

  // push 지킴이
  if (isObj(raw.guard)) {
    const g = raw.guard
    if (Array.isArray(g.protectedBranches)) {
      c.guard.protectedBranches = g.protectedBranches
        .map(b => str(b, 100))
        .filter((b): b is string => !!b && /^[\w./-]+$/.test(b))
        .slice(0, 10)
    }
    c.guard.protectedNote = str(g.protectedNote, 120) ?? ''
    c.guard.askNoBranch = g.askNoBranch === true
  }

  // 끄는 폴더
  if (Array.isArray(raw.offPaths)) {
    c.offPaths = raw.offPaths
      .map(p => str(p, 300))
      .filter((p): p is string => {
        if (!p) return false
        try {
          new RegExp(p, 'i')
          return true
        } catch {
          errors.push(`offPaths 의 '${p}' 는 정규식이 아니라 뺐어요.`)
          return false
        }
      })
      .slice(0, 10)
  }

  // 하위 폴더 가지
  if (raw.watch === null) c.watch = null
  else if (isObj(raw.watch)) {
    const folder = str(raw.watch.folder, 200)
    const branch = str(raw.watch.branch, 100)
    if (folder && branch) c.watch = { folder, branch, label: str(raw.watch.label, 16) ?? folder }
    else errors.push('watch 는 folder 와 branch 가 있어야 해요.')
  }
  return { config: c, errors }
}

/** 이 작업 폴더에서 모드를 끄는가(설정 offPaths) */
export function isOffPath(cwd: string, offPaths: readonly string[]): boolean {
  return offPaths.some(p => {
    try {
      return new RegExp(p, 'i').test(cwd)
    } catch {
      return false
    }
  })
}

// ───────────────────────── 1. push 검사 ─────────────────────────

/**
 * 셸 명령 한 줄에서 git push 마디를 찾아, 사람에게 물어야 할 까닭들을 돌려준다.
 * 까닭이 없으면 빈 배열 — 그대로 통과.
 */
export function pushConcerns(command: string, guard: DeskConfig['guard'] = DEFAULT_CONFIG.guard): string[] {
  const reasons: string[] = []
  const protectedRe = guard.protectedBranches.length > 0
    ? new RegExp(`(^|:|\\+)(refs/heads/)?(${guard.protectedBranches.map(b => b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`)
    : null
  // ; && || | 줄바꿈으로 나눈 마디마다 본다.
  for (const segment of command.split(/;|&&|\|\||\||\r?\n/)) {
    const m = /\bgit\b(?:\s+-[cC]\s+\S+)*\s+push\b(.*)$/.exec(segment)
    if (!m) continue
    const tokens = (m[1] ?? '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map(t => t.replace(/^["']|["']$/g, ''))
    const flags = tokens.filter(t => t.startsWith('-'))
    const args = tokens.filter(t => !t.startsWith('-'))
    const refspecs = args.slice(1)

    if (flags.some(f => f === '-f' || f === '--force' || f.startsWith('--force-with-lease') || f === '--force-if-includes')
      || refspecs.some(r => r.startsWith('+'))) {
      reasons.push('덮어 올리기(--force)예요 — 남의 커밋을 지울 수 있어요.')
    }
    const hit = protectedRe ? refspecs.find(r => protectedRe.test(r)) : undefined
    if (hit) {
      const name = hit.replace(/^.*[:+]/, '').replace(/^refs\/heads\//, '')
      reasons.push(`보호 가지(${name})에 올려요.${guard.protectedNote ? ` ${guard.protectedNote}` : ''}`)
    }
    if (protectedRe && flags.some(f => f === '--all' || f === '--mirror')) {
      reasons.push('--all/--mirror 는 보호 가지까지 한꺼번에 올릴 수 있어요.')
    }
    const isDelete = flags.some(f => f === '-d' || f === '--delete')
    if (guard.askNoBranch && refspecs.length === 0 && !isDelete && !flags.some(f => f === '--tags')) {
      reasons.push('가지 이름이 없어요 — 지금 가지가 어디로 갈지 확실하지 않아요.')
    }
  }
  return [...new Set(reasons)]
}

// ───────────────────────── 2. 상태 줄 ─────────────────────────

/** 경로 끝 폴더 이름 */
function baseName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

/** 경로의 위 폴더(맨 위면 null) */
function parentDir(path: string): string | null {
  const trimmed = path.replace(/[\\/]+$/, '')
  const i = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (i <= 0) return null
  const up = trimmed.slice(0, i)
  // 'C:' 처럼 드라이브만 남으면 끝
  return /^[A-Za-z]:$/.test(up) ? null : up
}

/** 그 폴더의 git 가지 이름 — git 저장소가 아니면 null */
async function branchOf($: EngineInterface, dir: string): Promise<string | null> {
  try {
    const r = await $.process.run(['git', '-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeoutMs: 5000 })
    return r.exitCode === 0 ? r.stdout.trim() : null
  } catch {
    return null
  }
}

async function refreshStatus($: EngineInterface, cwd: string, cfg: DeskConfig): Promise<void> {
  const parts: string[] = []
  const own = await branchOf($, cwd)
  parts.push(own ? `${baseName(cwd)} · ${own}` : baseName(cwd))
  if (own && cfg.guard.protectedBranches.includes(own)) parts.push(`⚠ 보호 가지(${own})에서 작업 중`)

  // 설정한 하위 폴더가 정한 가지에 있는지(예: 합치기 전용 폴더가 develop 인지)
  if (cfg.watch && baseName(cwd) !== cfg.watch.folder) {
    const sub = await branchOf($, `${cwd}/${cfg.watch.folder}`)
    if (sub) parts.push(sub === cfg.watch.branch ? `${cfg.watch.label} ${sub}` : `⚠ ${cfg.watch.label}가 ${sub} (${cfg.watch.branch} 아님)`)
  }
  $.ui.status(parts.join('  |  '))
}

// ───────────────────────── 3. 현황판 표 파일 ─────────────────────────

/** 마크다운 꾸밈(굵게·코드·링크)을 벗겨 읽기 쉬운 글로 */
function plain(cell: string): string {
  return cell
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim()
}

/** 파일의 첫 마크다운 표를 읽는다: 머리줄 칸 이름 + 줄마다 칸 글(구분줄 뺌) */
export function parseBoard(text: string): { headers: string[]; rows: string[][] } {
  let headers: string[] = []
  const rows: string[][] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) {
      if (headers.length > 0) break // 첫 표가 끝났다
      continue
    }
    if (/^\s*\|\s*:?-/.test(line)) continue
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(c => plain(c))
    if (headers.length === 0) headers = cells
    else rows.push(cells)
  }
  return { headers, rows }
}

/** 작업 폴더에서 위로 올라가며 표 파일을 찾는다(하위 작업 폴더에서 연 세션도 찾게) */
async function findBoard($: EngineInterface, cwd: string, file: string): Promise<{ path: string; text: string } | null> {
  let dir: string | null = cwd
  for (let depth = 0; dir && depth < 6; depth += 1) {
    const path = `${dir}/${file}`
    try {
      return { path, text: await $.fs.read(path) }
    } catch {
      dir = parentDir(dir)
    }
  }
  return null
}

async function refreshBoard($: EngineInterface, cwd: string, cfg: DeskConfig): Promise<void> {
  if (!cfg.board) return
  const found = await findBoard($, cwd, cfg.board.file)
  const readAt = await $.clock.now()
  const next: Board = found
    ? { path: found.path, ...parseBoard(found.text), readAt }
    : { path: null, headers: [], rows: [], readAt, error: `${cfg.board.file} 을 찾지 못했어요.` }
  // 내용이 같으면 쓰지 않는다 — 30초마다 칸을 다시 그리지 않게.
  const prev = await read($, board)
  if (prev && prev.path === next.path && JSON.stringify(prev.rows) === JSON.stringify(next.rows) && prev.error === next.error) return
  await update($, board, () => next)
}

// ───────────────────────── 4. 일감(Jira · GitHub) ─────────────────────────

/** MCP 결과의 글 조각을 이어 붙이고, JSON 이 아니면("Error: …") 그 앞부분을 오류로 던진다 */
function jsonText(content: readonly { type: string; text?: string }[] | undefined): string {
  const text = (content ?? []).map(b => (b.type === 'text' ? (b.text ?? '') : '')).join('')
  if (!text.trimStart().startsWith('{')) throw new Error(text.trim().slice(0, 160) || '응답이 비었어요.')
  return text
}

/** 이름에서 글자·숫자만 소문자로 — MCP 서버 이름과 도구 이름 속 서버 부분을 견줄 때 */
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * 세션에 붙은 MCP 중 Jira 검색 도구(searchJiraIssuesUsingJql)를 가진 서버를 찾는다.
 * 설정에 서버 이름이 있으면 그것, 없으면 도구 목록에서 찾고, 그래도 없으면 이름에 atlassian/jira 가 든 서버.
 */
async function jiraServer($: EngineInterface, cfg: DeskConfig): Promise<string | null> {
  const fixed = cfg.tasks?.jira?.server
  if (fixed) return fixed
  const { value } = await $.state.get({ plugin: 'engine', key: 'servers' })
  const servers = (value ?? []).filter(s => s.state === 'connected')
  const tools = await $.tool.list().catch(() => [])
  const owner = tools.map(t => /^mcp__(.+)__searchJiraIssuesUsingJql$/.exec(t.name)?.[1]).find(Boolean)
  if (owner) {
    const hit = servers.find(s => squash(s.name) === squash(owner))
    return hit ? hit.name : owner
  }
  return servers.find(s => /atlassian|jira/i.test(s.name))?.name ?? null
}

type JiraNode = {
  key: string
  webUrl?: string
  fields?: {
    summary?: string
    status?: { name?: string }
    labels?: string[]
    duedate?: string | null
    issuetype?: { name?: string }
    parent?: { key?: string; fields?: { summary?: string } }
    assignee?: { displayName?: string } | null
    description?: string | null
    updated?: string
  }
}

/** searchJiraIssuesUsingJql 결과 글(JSON)에서 일감 목록과 다음 쪽 표를 꺼낸다. JSON 이 아니면 오류로 던진다. */
export function parseJira(text: string, list: 'p' | 'r', site: string): { items: TaskItem[]; nextToken: string | null } {
  if (!text.trimStart().startsWith('{')) throw new Error(text.trim().slice(0, 160) || 'Jira 응답이 비었어요.')
  const data = JSON.parse(text) as {
    issues?: { nodes?: JiraNode[]; pageInfo?: { hasNextPage?: boolean; endCursor?: string } } | JiraNode[]
  }
  const block = Array.isArray(data.issues) ? { nodes: data.issues } : (data.issues ?? {})
  const page = 'pageInfo' in block ? block.pageInfo : undefined
  return {
    items: (block.nodes ?? []).map(n => {
      const parent = n.fields?.parent
      return {
        key: n.key,
        summary: n.fields?.summary ?? '',
        status: n.fields?.status?.name ?? '',
        url: n.webUrl ?? `https://${site}/browse/${n.key}`,
        list,
        isUnassigned: !n.fields?.assignee,
        type: n.fields?.issuetype?.name ?? '',
        labels: n.fields?.labels ?? [],
        due: n.fields?.duedate ?? null,
        parent: parent?.key ? `${parent.key} ${parent.fields?.summary ?? ''}`.trim() : null,
      }
    }),
    nextToken: page?.hasNextPage && page.endCursor ? page.endCursor : null,
  }
}

/** JQL 하나를 쪽마다 끝까지(상한까지) 받아 온다 */
async function fetchJira($: EngineInterface, server: string, site: string, jql: string, list: 'p' | 'r'): Promise<TaskItem[]> {
  const all: TaskItem[] = []
  let token: string | null = null
  for (let i = 0; i < JIRA_MAX_PAGES; i += 1) {
    const res = await $.mcp.call(server, 'searchJiraIssuesUsingJql', {
      cloudId: site,
      jql,
      maxResults: JIRA_PAGE,
      fields: ['summary', 'status', 'labels', 'duedate', 'parent', 'issuetype', 'assignee'],
      ...(token ? { nextPageToken: token } : {}),
    })
    if (res.isError) throw new Error(jsonText(res.content).slice(0, 160))
    const page = parseJira(jsonText(res.content), list, site)
    all.push(...page.items)
    token = page.nextToken
    if (!token) break
  }
  return all
}

type GitHubIssue = {
  number?: number
  title?: string
  state?: string
  url?: string
  labels?: { name?: string }[]
  assignees?: unknown[]
  milestone?: { title?: string; dueOn?: string | null } | null
}

/** gh issue list --json 결과를 일감 목록으로 */
export function parseGitHub(text: string, list: 'p' | 'r'): TaskItem[] {
  const data = JSON.parse(text || '[]') as GitHubIssue[]
  return data.map(i => ({
    key: `#${i.number ?? '?'}`,
    summary: i.title ?? '',
    status: i.state ?? '',
    url: i.url ?? '',
    list,
    isUnassigned: !i.assignees || i.assignees.length === 0,
    type: '',
    labels: (i.labels ?? []).map(l => l.name ?? '').filter(Boolean),
    due: i.milestone?.dueOn ? i.milestone.dueOn.slice(0, 10) : null,
    parent: i.milestone?.title ?? null,
  }))
}

/** gh 명령 — 저장소를 정했으면 --repo, 아니면 작업 폴더의 저장소 */
async function gh($: EngineInterface, cwd: string, cfg: DeskConfig, args: string[]): Promise<string> {
  const repo = cfg.tasks?.github?.repo
  const r = await $.process.run(['gh', ...args, ...(repo ? ['--repo', repo] : [])], { cwd, timeoutMs: 20_000 })
  if (r.exitCode !== 0) throw new Error((r.stderr || r.stdout).trim().slice(0, 160) || `gh 가 ${r.exitCode} 로 끝났어요.`)
  return r.stdout
}

async function fetchGitHub($: EngineInterface, cwd: string, cfg: DeskConfig, query: string, list: 'p' | 'r'): Promise<TaskItem[]> {
  const out = await gh($, cwd, cfg, [
    'issue', 'list', '--search', query, '--limit', String(GITHUB_LIMIT),
    '--json', 'number,title,state,url,labels,assignees,milestone',
  ])
  return parseGitHub(out, list)
}

async function refreshTasks($: EngineInterface, cwd: string, cfg: DeskConfig): Promise<void> {
  const t = cfg.tasks
  if (!t) return
  const prev = await read($, tasks)
  await update($, tasks, () => ({ items: prev?.items ?? [], readAt: prev?.readAt ?? 0, isLoading: true }))
  let next: Tasks
  try {
    const keys = ['p', 'r'] as const
    let lists: TaskItem[][]
    if (t.source === 'jira') {
      const server = await jiraServer($, cfg)
      if (!server) throw new Error('Jira(Atlassian) 연결을 찾지 못했어요. 연결하거나 설정에 서버 이름을 적어 주세요.')
      const site = t.jira?.site ?? ''
      lists = await Promise.all(t.lists.map((l, i) => fetchJira($, server, site, l.query, keys[i] ?? 'r')))
    } else {
      lists = await Promise.all(t.lists.map((l, i) => fetchGitHub($, cwd, cfg, l.query, keys[i] ?? 'r')))
    }
    next = { items: lists.flat(), readAt: await $.clock.now(), isLoading: false }
  } catch (err) {
    next = { items: prev?.items ?? [], readAt: prev?.readAt ?? 0, isLoading: false, error: err instanceof Error ? err.message : String(err) }
  }
  await update($, tasks, () => next)
}

/** 상세 화면을 열 때 그 일감의 설명만 따로 불러온다(목록에 다 받으면 응답이 너무 커진다) */
async function loadDetail($: EngineInterface, cwd: string, cfg: DeskConfig, key: string): Promise<void> {
  await update($, detail, () => ({ key, description: '', updated: '', isLoading: true }))
  let next: TaskDetail
  try {
    if (cfg.tasks?.source === 'github') {
      const out = await gh($, cwd, cfg, ['issue', 'view', key.replace(/^#/, ''), '--json', 'body,updatedAt'])
      const d = JSON.parse(out) as { body?: string; updatedAt?: string }
      next = { key, description: (d.body ?? '').slice(0, DESC_MAX), updated: d.updatedAt ?? '', isLoading: false }
    } else {
      const server = await jiraServer($, cfg)
      if (!server) throw new Error('Jira(Atlassian) 연결을 찾지 못했어요.')
      const res = await $.mcp.call(server, 'getJiraIssue', {
        cloudId: cfg.tasks?.jira?.site ?? '',
        issueIdOrKey: key,
        fields: ['description', 'updated'],
        fieldsByKeys: true,
        responseContentFormat: 'markdown',
      })
      if (res.isError) throw new Error(jsonText(res.content).slice(0, 160))
      const data = JSON.parse(jsonText(res.content)) as { issues?: { nodes?: JiraNode[] } }
      const f = data.issues?.nodes?.[0]?.fields
      next = { key, description: (f?.description ?? '').slice(0, DESC_MAX), updated: f?.updated ?? '', isLoading: false }
    }
  } catch (err) {
    next = { key, description: '', updated: '', isLoading: false, error: err instanceof Error ? err.message : String(err) }
  }
  // 그새 다른 일감을 열었으면 덮지 않는다(늦게 온 응답).
  const sel = await read($, selected)
  if (sel?.kind === 'task' && sel.key === key) await update($, detail, () => next)
}

/** '3분 전' 같은 짧은 시각 */
function ago(now: number, at: number): string {
  if (!at) return '아직 안 읽음'
  const min = Math.floor((now - at) / 60000)
  if (min < 1) return '방금'
  if (min < 60) return `${min}분 전`
  return `${Math.floor(min / 60)}시간 전`
}

// ───────────────────────── 칸 꾸밈 도우미 ─────────────────────────
// 색은 이름(테마 키)으로만 쓴다 — 밝은·어두운 테마 모두에서 그 앱의 색으로 바뀐다.

type Tone = 'success' | 'warning' | 'suggestion' | 'claude' | 'inactive' | 'error'

/** 현황판 줄 글에서 점 색을 고른다(막힘·끝·진행 같은 말) */
export function boardTone(text: string): Tone {
  if (/⚠|금지|막힘|기다리|blocked|waiting/i.test(text)) return 'warning'
  if (/끝|완료|합침|done|merged/i.test(text)) return 'success'
  if (/시작|진행|doing|in progress/i.test(text)) return 'suggestion'
  return 'inactive'
}

/** 일감 제목 앞의 [개선]·[보안] 같은 꼬리표를 떼어 따로 보여 준다 */
export function splitTag(summary: string): { tag: string | null; title: string } {
  const m = /^\s*\[([^\]]{1,20})\]\s*(.*)$/.exec(summary)
  return m ? { tag: m[1] ?? null, title: m[2] ?? '' } : { tag: null, title: summary }
}

/** 이 컴퓨터 시간대의 UTC 와의 차이(ms) */
const localOffset = (at: number) => -new Date(at).getTimezoneOffset() * 60_000

/** 마감일 'YYYY-MM-DD' → '12/28' 과 색(지남=빨강, 3일 안=주황). offsetMs = 시간대(기본 이 컴퓨터) */
export function dueLabel(due: string, now: number, offsetMs = localOffset(now)): { text: string; tone: Tone | null } {
  const [y, m, d] = due.split('-').map(Number)
  if (!y || !m || !d) return { text: due, tone: null }
  const DAY = 86_400_000
  const today = Math.floor((now + offsetMs) / DAY)
  const days = Date.UTC(y, m - 1, d) / DAY - today
  const text = `${m}/${d}`
  if (days < 0) return { text: `${text} 지남`, tone: 'error' }
  if (days <= 3) return { text, tone: 'warning' }
  return { text, tone: null }
}

/** 서랍 구역 — 일감 목록 둘(p·r)·현황판(s)·리소스(m)·토큰(t) */
type Section = 'p' | 'r' | 's' | 'm' | 't'
function isSection(v: unknown): v is Section {
  return v === 'p' || v === 'r' || v === 's' || v === 'm' || v === 't'
}
/** 늘 있는 구역(설정과 상관없이 보이는 단추) */
const isFixedSection = (k: Section) => k === 'm' || k === 't'
const LIST_TONE: Record<'p' | 'r', Tone> = { p: 'claude', r: 'suggestion' }

/** 마감 정렬: 마감 지남·3일 안을 맨 위(마감 이른 순), 나머지는 받은 순서 그대로 */
export function sortByDue(list: TaskItem[], now: number, offsetMs?: number): TaskItem[] {
  const isSoon = (i: TaskItem) => !!i.due && dueLabel(i.due, now, offsetMs).tone !== null
  const soon = list.filter(isSoon).sort((a, b) => (a.due ?? '').localeCompare(b.due ?? ''))
  return [...soon, ...list.filter(i => !isSoon(i))]
}

/** 상세 설명 미리보기 — 마크다운 꾸밈을 벗기고 줄을 이어 세 줄 안에 보이게 */
export function plainDesc(md: string): string {
  return md
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '· ')
    .replace(/\s*\n+\s*/g, ' ')
    .trim()
    .slice(0, 400)
}

/** 빈칸 표시 글((적어 주세요)·—)은 흐리게 */
function isPlaceholder(text: string): boolean {
  return text === '' || text === '—' || /^\(.*(적어|적음).*\)$/.test(text)
}

// ───────────────────────── 5. 계기판(플랜 사용량·컴퓨터 자원) ─────────────────────────

/** 자원 읽기 = disk-band(MIT)의 윈도우 스크립트를 그대로 씀 — 디스크·메모리·CPU·핑·Claude 세션 수·개발 서버 포트 */
const STATS_SCRIPT = 'scripts/stats-windows.ps1'

const GB = 1024 * 1024 * 1024

type Resources = Omit<Meters, 'limits' | 'readAt'>

const NO_RESOURCES: Resources = {
  cpu: null, memUsed: null, memTotal: null, diskUsed: null, diskTotal: null,
  online: null, pingMs: null, sessions: null, servers: null,
}

/** stats-windows.ps1 의 JSON 한 줄을 GB·개수로 — 못 읽은 칸은 null */
export function parseStats(out: string): Resources {
  let raw: {
    disk?: { total?: number; free?: number } | null
    mem?: { total?: number; free?: number } | null
    cpu?: number | null
    online?: boolean
    pingMs?: number
    sessions?: number | null
    ports?: number[] | null
  }
  try {
    raw = JSON.parse(out.trim())
  } catch {
    return NO_RESOURCES
  }
  const num = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) ? n : null)
  const gb = (n: number | null) => (n === null ? null : Math.round((n / GB) * 10) / 10)
  const diskTotal = num(raw.disk?.total)
  const diskFree = num(raw.disk?.free)
  const memTotal = num(raw.mem?.total)
  const memFree = num(raw.mem?.free)
  const cpu = num(raw.cpu)
  return {
    cpu: cpu === null ? null : Math.round(cpu),
    memTotal: gb(memTotal),
    memUsed: memTotal !== null && memFree !== null ? gb(memTotal - memFree) : null,
    diskTotal: gb(diskTotal),
    diskUsed: diskTotal !== null && diskFree !== null ? gb(diskTotal - diskFree) : null,
    online: typeof raw.online === 'boolean' ? raw.online : null,
    pingMs: raw.online ? num(raw.pingMs) : null,
    sessions: num(raw.sessions),
    servers: Array.isArray(raw.ports) ? raw.ports.length : null,
  }
}

async function readResources($: EngineInterface): Promise<Resources> {
  try {
    const r = await $.process.run(
      ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', `${$.plugin.root}/${STATS_SCRIPT}`],
      { timeoutMs: 20_000 },
    )
    if (r.exitCode === 0) return parseStats(r.stdout)
  } catch {
    // PowerShell 이 없거나(맥·리눅스) 늦으면 자원 칸만 비운다 — 플랜 사용량은 그대로 보인다.
  }
  return NO_RESOURCES
}

async function refreshMeters($: EngineInterface): Promise<void> {
  // 플랜 한도는 마지막 Claude 응답이 알려 준 값(상태 줄과 같은 숫자) — 부르는 데 비용 없음.
  const usage = await $.session.usage().catch(() => null)
  const limits = (usage?.rateLimits ?? []).map(l => ({ kind: l.kind, percent: l.percentUsed, resetsAt: l.resetsAt ?? null }))
  const res = await readResources($)
  const readAt = await $.clock.now()
  await update($, meters, () => ({ limits, ...res, readAt }))
}

// ───────────────────────── 5-1. 토큰 사용량 ─────────────────────────

const ZERO: TokenCounts = { requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

/** 응답 하나의 토큰(API 가 알려 준 꼴) */
type StepUsage = {
  model: string
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

const plus = (c: TokenCounts, u: StepUsage): TokenCounts => ({
  requests: c.requests + 1,
  input: c.input + u.input_tokens,
  output: c.output + u.output_tokens,
  cacheRead: c.cacheRead + u.cache_read_input_tokens,
  cacheWrite: c.cacheWrite + u.cache_creation_input_tokens,
})

/**
 * 응답 하나를 합계에 더한다. 세션 id 가 바뀌었으면(/clear·다른 세션 이어 받기) 처음부터 센다.
 * isSub = 하위 에이전트의 응답(본 대화와 따로 센다).
 */
export function addUsage(prev: TokenTally | null, sessionId: string, now: number, u: StepUsage, isSub: boolean): TokenTally {
  const base: TokenTally = prev && prev.sessionId === sessionId
    ? prev
    : { sessionId, since: now, models: [], main: ZERO, sub: ZERO }
  const has = base.models.some(m => m.model === u.model)
  const models = has
    ? base.models.map(m => (m.model === u.model ? { model: m.model, ...plus(m, u) } : m))
    : [...base.models, { model: u.model, ...plus(ZERO, u) }]
  return {
    ...base,
    models,
    main: isSub ? base.main : plus(base.main, u),
    sub: isSub ? plus(base.sub, u) : base.sub,
  }
}

/** 토큰 수를 짧게: 9,876 · 1.2만 · 3.4억 */
export function fmtTokens(n: number): string {
  if (n >= 100_000_000) return `${(Math.round(n / 10_000_000) / 10).toLocaleString('en-US')}억`
  if (n >= 10_000) {
    const man = n / 10_000
    return `${(man >= 100 ? Math.round(man) : Math.round(man * 10) / 10).toLocaleString('en-US')}만`
  }
  return n.toLocaleString('en-US')
}

/** 모델 id → 짧은 이름('claude-opus-5-5' → 'Opus 5.5'). 모르는 꼴은 그대로 */
export function modelLabel(id: string): string {
  const m = /claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?:-|$|\[)/i.exec(id)
  if (!m) return id
  const name = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1).toLowerCase()
  return m[3] ? `${name} ${m[2]}.${m[3]}` : `${name} ${m[2]}`
}

/** /context 항목 id → 화면 이름(모르는 항목은 엔진이 준 이름 그대로) */
const CATEGORY_NAME: Record<string, string> = {
  system_prompt: '시스템 프롬프트',
  system_tools: '기본 도구',
  mcp_tools: 'MCP 도구',
  mcp_instructions: 'MCP 안내',
  custom_agents: '에이전트',
  memory_files: '메모리·CLAUDE.md',
  skills: '스킬',
  messages: '대화 내용',
}

/**
 * 대화창 채움·항목별 크기·예상 비용·캐시를 읽는다. 항목별 크기는 'summary'(이 컴퓨터에서 추정,
 * API 요청 없음)로만 — 'full' 은 도구·메모리마다 요청을 보내므로 쓰지 않는다.
 */
async function refreshTokens($: EngineInterface): Promise<void> {
  const u = await $.session.usage({ breakdown: 'summary' }).catch(() => null)
  if (!u) return
  const categories = (u.context.breakdown?.categories ?? [])
    .filter(c => c.kind === 'used' && c.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 6)
    .map(c => ({ name: (c.id && CATEGORY_NAME[c.id]) || c.name, tokens: c.tokens }))
  const readAt = await $.clock.now()
  const cache = u.promptCache
  await update($, tokenView, () => ({
    tokens: u.context.tokens ?? null,
    window: u.context.window,
    percent: u.context.percent ?? null,
    categories,
    costUsd: u.cost ? u.cost.usd : null,
    hasUnknownPrice: !!u.cost?.hasUnknownPrice,
    cacheExpiresAt: cache?.isWarm && cache.expiresAt !== undefined ? cache.expiresAt : null,
    readAt,
  }))
}

/** 초기화 시각 → '15:00' (5시간) 또는 '12/12 15:00' (그 밖). offsetMs = 시간대(기본 이 컴퓨터) */
export function resetLabel(iso: string | null, kind: string, offsetMs?: number): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const k = new Date(t + (offsetMs ?? localOffset(t)))
  const hm = `${String(k.getUTCHours()).padStart(2, '0')}:${String(k.getUTCMinutes()).padStart(2, '0')}`
  return kind === 'five_hour' ? hm : `${k.getUTCMonth() + 1}/${k.getUTCDate()} ${hm}`
}

/** 막대 색: 평소 파랑, 75% 넘으면 주황, 90% 넘으면 빨강 */
function meterTone(percent: number): Tone {
  if (percent >= 90) return 'error'
  if (percent >= 75) return 'warning'
  return 'suggestion'
}

/** 목록에 쓰는 짧은 글 — 칸이 좁아 길면 잘라 '…' */
export function short(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

/** 다른 모드가 띠에 아무것도 안 그렸는가(빈 Box) — disk-band 의 isEmpty 와 같은 판정 */
function isEmptyTree(tree: unknown): boolean {
  if (!tree || typeof tree !== 'object') return true
  const { type, children } = tree as { type?: unknown; children?: unknown }
  return type === 'Box' && (!Array.isArray(children) || children.length === 0)
}

// ───────────────────────── 6. Claude 에게 맡기는 설정 글 ─────────────────────────

/** [내 대화로 빠른 말 만들기] — 설치한 사람의 대화 기록을 살펴 자주 하는 말을 단추로 */
export const SETUP_QUICK_PROMPT = [
  '작업대(semo-desk) 빠른 말 단추를 내 대화 습관에 맞게 만들어줘.',
  '1) ~/.claude/projects 아래 최근 대화 기록(.jsonl)에서 내가 직접 입력한 메시지만 모아(도구 결과·자동으로 붙은 글·긴 붙여넣기는 빼고) 자주 반복하는 짧은 요청을 찾아줘.',
  '2) 비슷한 말끼리 묶어 2~3개 갈래(탭)와 8~12개 단추로 제안해줘. 단추 이름은 2~6자, 누르면 입력창에 넣을 글은 내가 실제로 쓰던 말투로.',
  '3) 사람 이름·연락처·주소·비밀번호·키·회사 내부 주소 같은 것은 넣지 마.',
  '4) 표로 보여 주고 내가 고르거나 고친 뒤에 desk_config_set 도구로 quick 만 저장해줘.',
].join('\n')

/** [일감 연결] — 일감 공급원과 목록 검색식을 함께 정한다 */
export const SETUP_TASKS_PROMPT = [
  '작업대(semo-desk) 서랍의 일감 칸을 연결해줘.',
  '1) Jira(Atlassian 연결)와 GitHub 이슈(gh) 중 무엇을 쓸지 나에게 물어봐줘.',
  '2) 구분 단추 1~2개(예: 진행 중·검토 중)에 넣을 검색식을 같이 정해줘 — Jira 는 JQL(사이트 주소도), GitHub 은 이슈 검색어(예: is:open assignee:@me label:doing).',
  '3) 한 번 검색해 보고 결과 건수를 보여 준 뒤 desk_config_set 도구로 tasks 만 저장해줘.',
].join('\n')

/** [설정] — 지금 설정을 보여 주고 바꿀 것을 묻는다 */
export const SETUP_ALL_PROMPT = '작업대(semo-desk) 설정을 desk_config_get 으로 읽어서 쉽게 보여 주고, 바꿀 것이 있는지 물어봐줘.'

/** 설정 도구 설명(모델이 읽는다) — 칸마다 뜻을 적어 둔다 */
const CONFIG_HELP = [
  '작업대(semo-desk) 모드 설정. 칸:',
  "- tasks: 일감 칸. null=없음. { source: 'jira'|'github', lists: [{ label, query, sortByDue? }] (1~2개, 서랍의 구분 단추), jira: { site: 'acme.atlassian.net', server?: MCP 서버 이름 }, github: { repo?: 'owner/name' } }. Jira query=JQL, GitHub query=이슈 검색어.",
  "- board: 현황판 칸. null=없음. { file: '마크다운 표 파일 이름', label: '단추 이름' } — 작업 폴더에서 위로 올라가며 찾는다.",
  "- quick: 빠른 말. { groups: [{ key, label }] (4개까지, 탭), actions: [{ group, key, label, text }] (24개까지, 누르면 입력창에 text 를 채움) }.",
  "- guard: push 지킴이. { protectedBranches: ['main'], protectedNote: '보호 가지에 올릴 때 덧붙일 말', askNoBranch: 가지 이름 없는 push 도 물을지 }.",
  '- offPaths: 작업 폴더가 이 정규식(대소문자 무시)에 맞으면 모드 전체를 끈다(사람 없는 자동 작업 등).',
  "- watch: 상태 줄에 함께 보일 하위 폴더 가지. null=없음. { folder, branch, label }.",
].join('\n')

// ───────────────────────── 등록 ─────────────────────────

export const register: Register = on => {
  // 모듈 변수는 다시 불러오면 처음부터 — session.start 가 다시 채운다(다시 불러도 session.start 는 다시 돈다).
  let cwd = '.'
  /** 끄는 폴더(설정 offPaths)에서 연 세션이면 true — 모드 전체가 아무것도 하지 않는다 */
  let isOff = false
  /** 지금 설정(저장소에서 읽음) — 그릴 때는 config atom 을 읽는다 */
  let cfg: DeskConfig = DEFAULT_CONFIG

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    cwd = e.cwd
    cfg = normalizeConfig(await $.store.get(STORE_KEY).catch(() => undefined)).config
    isOff = isOffPath(cwd, cfg.offPaths)
    // 끄는 폴더: 칸·명령·타이머 없음, 아래 훅들도 그냥 통과(사람이 없어 확인 창을 띄우면 멈춘다).
    if (isOff) return started
    await update($, config, () => cfg)

    await $.command.register({ name: 'semo', description: '입력창 위 작업대 서랍 펴기' })
    // 설정 도구 — Claude 가 사람 말("빠른 말 바꿔줘", "일감을 GitHub 이슈로")을 듣고 부른다.
    await $.tool.register({
      name: 'desk_config_get',
      description: `${CONFIG_HELP}\n지금 설정을 JSON 으로 돌려준다.`,
      inputSchema: { type: 'object', properties: {} },
      isReadOnly: true,
      searchHint: 'semo-desk 작업대 서랍 설정 빠른 말 일감 Jira GitHub 현황판 push',
      whenToUse: '사용자가 작업대(semo-desk) 서랍·빠른 말·일감 칸·push 지킴이 설정을 보거나 바꾸려 할 때',
    })
    await $.tool.register({
      name: 'desk_config_set',
      description: `${CONFIG_HELP}\n주는 칸만 바꾼다(최상위 칸 단위로 통째 교체, 빠진 칸은 그대로). 틀린 칸은 버리고 까닭을 돌려준다.`,
      inputSchema: {
        type: 'object',
        properties: {
          tasks: { type: ['object', 'null'] },
          board: { type: ['object', 'null'] },
          quick: { type: 'object' },
          guard: { type: 'object' },
          offPaths: { type: 'array', items: { type: 'string' } },
          watch: { type: ['object', 'null'] },
        },
      },
      searchHint: 'semo-desk 작업대 서랍 설정 저장 빠른 말 일감 Jira GitHub',
      whenToUse: '사용자가 정한 작업대(semo-desk) 설정을 저장할 때 — 저장 전 사용자에게 바꿀 내용을 보여 준다',
    })

    void refreshStatus($, cwd, cfg)
    void refreshBoard($, cwd, cfg)
    void refreshTasks($, cwd, cfg)
    // 다시 불러오면 every 는 멈추고 여기서 새로 건다. 설정이 바뀌어도 cfg 를 그때그때 읽는다.
    $.clock.every(60_000, () => void refreshStatus($, cwd, cfg))
    $.clock.every(30_000, () => void refreshBoard($, cwd, cfg))
    $.clock.every(5 * 60_000, () => void refreshTasks($, cwd, cfg))
    void refreshMeters($)
    $.clock.every(30_000, () => void refreshMeters($))
    return started
  })

  // 설정 도구의 실제 일
  // 이름은 이 모드가 방금 등록한 도구라 엔진이 만든 형식 목록에 아직 없을 수 있다 — 형식 검사만 넘긴다(as never).
  // ★ 등록한 도구의 result 는 글(string)·글 묶음(배열)만 받는다 — 객체를 주면 엔진이 "output shape" 오류로 막는다
  //   (12-08 실제 세션에서 확인). 그래서 JSON 을 글로 바꿔 result 에 넣는다.
  // 실패는 { deny } 로 돌려준다 — 그래야 모델이 오류 결과로 읽는다(isError 꼴은 엔진만 만든다).
  on('tool.run', { tool: 'mcp__semo-desk__desk_config_get' as never }, async () => {
    const text = JSON.stringify(cfg, null, 2)
    return { result: text, content: [{ type: 'text' as const, text }] }
  }).catch(() => ({ deny: '설정을 읽지 못했어요.' }))
  on('tool.run', { tool: 'mcp__semo-desk__desk_config_set' as never }, async ($, e: unknown) => {
    const input = (e as unknown as { input?: unknown }).input ?? e
    const patch = isObj(input) ? input : {}
    const merged: Record<string, unknown> = { ...cfg }
    for (const k of ['tasks', 'board', 'quick', 'guard', 'offPaths', 'watch'] as const) {
      if (k in patch) merged[k] = patch[k]
    }
    const { config: next, errors } = normalizeConfig(merged)
    await $.store.set(STORE_KEY, next)
    // 바꾼 뒤: atom 갱신 → 서랍 다시 그림, 바뀐 공급원은 바로 다시 읽는다
    // ($ 는 맨 위에 선언한 함수에만 넘길 수 있어 여기 그대로 둔다 — 엔진 규칙)
    const before = cfg
    cfg = next
    await update($, config, () => next)
    if (JSON.stringify(before.tasks) !== JSON.stringify(next.tasks)) {
      await update($, tasks, () => null)
      void refreshTasks($, cwd, cfg)
    }
    if (JSON.stringify(before.board) !== JSON.stringify(next.board)) {
      await update($, board, () => null)
      void refreshBoard($, cwd, cfg)
    }
    void refreshStatus($, cwd, cfg)
    const text = [
      errors.length > 0 ? `저장했지만 뺀 것이 있어요:\n- ${errors.join('\n- ')}` : '저장했어요. 서랍에 바로 보여요.',
      JSON.stringify(next, null, 2),
    ].join('\n\n')
    return { result: text, content: [{ type: 'text' as const, text }] }
  }).catch((_$, _e, next) => ({ deny: `설정을 저장하지 못했어요: ${next.error instanceof Error ? next.error.message : String(next.error)}` }))

  on('command.run', { command: 'semo' }, async $ => {
    if (isOff) return { text: '이 폴더에서는 작업대가 꺼져 있어요(설정 offPaths).' }
    await update($, bandOpen, () => true)
    void refreshBoard($, cwd, cfg)
    void refreshTasks($, cwd, cfg)
    return { text: '입력창 위 작업대 서랍을 폈어요.' }
  })

  // 1. push 지킴이 — 셸 도구(Bash·PowerShell)의 명령을 실행 전에 본다.
  on('classic.PreToolUse', { tool: /^(Bash|PowerShell)$/ }, ($, e, next) => {
    if (isOff) return next(e)
    const command = (e as unknown as { command?: unknown }).command
    const reasons = typeof command === 'string' ? pushConcerns(command, cfg.guard) : []
    if (reasons.length === 0) return next(e)
    return { ask: `push 지킴이: ${reasons.join(' ')} 정말 실행할까요?` }
  }).catch(($, e, next) =>
    // 검사 자체가 깨지면 막지 않고 묻는다 — 조용히 통과시키지 않게.
    next.called ? next(e) : { ask: 'push 지킴이: push 검사가 실패했어요. 그래도 실행할까요?' },
  )

  // 셸에서 git 을 만졌으면(가지 바꾸기 등) 상태 줄을, 현황판 파일을 만졌으면 현황판을 바로 고친다.
  on('tool.call', { tool: /^(Bash|PowerShell)$/ }, async ($, e, next) => {
    const ran = await next(e)
    if (isOff) return ran
    const command = (e as unknown as { command?: unknown }).command
    if (typeof command === 'string' && /\bgit\b/.test(command)) void refreshStatus($, cwd, cfg)
    if (typeof command === 'string' && cfg.board && command.includes(cfg.board.file)) void refreshBoard($, cwd, cfg)
    return ran
  }).catch(($, e, next) => next(e)) // 지켜보기만 하는 훅 — 실패해도 도구는 그대로

  // 답이 끝날 때마다 플랜 사용량을 다시 읽는다(한도는 Claude 응답이 알려 준다).
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (!isOff) {
      void refreshMeters($)
      void refreshTokens($)
    }
    return done
  }).catch(($, e, next) => next(e))

  // 응답(요청 한 번)마다 모델별 토큰을 더한다 — 본 대화와 하위 에이전트를 나눠 센다. 지켜보기만 한다.
  // turn.step 은 흘려 받는 이벤트 — 조각은 그대로 넘기고(yield*), 끝난 뒤 결과의 usage 만 읽는다.
  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    if (!isOff && r?.usage) {
      const u = r.usage
      try {
        const sessionId = await $.session.id()
        const now = await $.clock.now()
        await update($, tally, prev => addUsage(prev, sessionId, now, u, !!e.agentId))
      } catch {
        // 세기만 하는 훅 — 실패해도 응답은 그대로
      }
    }
    return r
  })

  // 현황판을 Edit/Write 로 고치면 바로 다시 읽는다.
  on('tool.call', { tool: /^(Edit|Write)$/ }, async ($, e, next) => {
    const ran = await next(e)
    const path = (e as unknown as { file_path?: unknown }).file_path
    if (!isOff && cfg.board && typeof path === 'string' && path.endsWith(cfg.board.file)) void refreshBoard($, cwd, cfg)
    return ran
  }).catch(($, e, next) => next(e))

  // 4. 입력창 위 서랍.
  //    ① 위 칸: [▲] + 구분 단추(설정한 일감 목록·현황판) + 리소스 단추. 펼치면 고른 것의 목록 → 줄을 누르면 상세.
  //    ② 빠른 말 줄: 갈래 탭 + 말 단추(비어 있으면 [내 대화로 빠른 말 만들기]) + [설정].
  //    단추는 모두 입력창에 글만 채운다(보내기는 사람이). 다른 모드가 그린 띠는 밑에 같이 그린다.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (isOff || e.props.hasSurvey) return next(e)
    const below = await next(e).catch(() => null)
    const { Box, Text, Button, Link, Progress } = $.ui.resolve(e)
    const conf = (await read($, config)) ?? DEFAULT_CONFIG
    const m = await read($, meters)
    const b = await read($, board)
    const t = await read($, tasks)
    const sel = await read($, selected)
    const det = await read($, detail)
    const isOpen = await read($, bandOpen)
    const savedSection = await read($, drawerTab)
    const all = await read($, showAll)
    const quickTab = await read($, bandTab)
    const tokView = await read($, tokenView)
    const tokTally = await read($, tally)
    // 세션 id 를 못 읽어도 서랍은 그린다('' = 모름 → 센 값을 그대로 보인다)
    const sessionNow = await $.session.id().catch(() => '')
    const now = await $.clock.now()

    // 구분 단추: 설정한 목록(1~2개) + 현황판
    const listDefs = conf.tasks?.lists ?? []
    const segs: { key: 'p' | 'r' | 's'; label: string }[] = [
      ...listDefs.map((l, i) => ({ key: (i === 0 ? 'p' : 'r') as 'p' | 'r', label: l.label })),
      ...(conf.board ? [{ key: 's' as const, label: conf.board.label }] : []),
    ]
    const items = t?.items ?? []
    const rows = b?.rows ?? []
    const headers = b?.headers ?? []
    const lists: Record<'p' | 'r', TaskItem[]> = {
      p: listDefs[0]?.sortByDue ? sortByDue(items.filter(i => i.list === 'p'), now) : items.filter(i => i.list === 'p'),
      r: listDefs[1]?.sortByDue ? sortByDue(items.filter(i => i.list === 'r'), now) : items.filter(i => i.list === 'r'),
    }
    const fallback: Section = segs[0]?.key ?? 'm'
    const section: Section = isSection(savedSection) && (isFixedSection(savedSection) || segs.some(s => s.key === savedSection)) ? savedSection : fallback
    const counts: Record<'p' | 'r' | 's', number> = { p: lists.p.length, r: lists.r.length, s: rows.length }
    const segLabel = (k: Section) => (k === 'm' ? '리소스' : k === 't' ? '토큰' : segs.find(s => s.key === k)?.label ?? '목록')
    const sourceName = conf.tasks?.source === 'github' ? 'GitHub' : 'Jira'

    // ── 누름 처리(그리는 동안에는 쓰지 않는다 — 모두 단추 안에서만 쓴다)
    const fill = async (text: string) => {
      const r = await $.prompt.fill({ text, mode: 'replace' })
      if (!r.isFilled) $.ui.toast('입력창에 넣지 못했어요(다른 창이 열려 있음).')
    }
    // 반응 빠르게: 값이 실제로 바뀌는 것만, 차례로 기다리지 않고 한꺼번에 쓴다.
    const openSection = (k: Section) => {
      const writes: Promise<unknown>[] = []
      if (k === 't') writes.push(refreshTokens($))
      if (sel) writes.push(update($, selected, () => null))
      // 열린 채 같은 구역을 다시 누르면 접는다(상세를 보던 중이면 목록으로만 돌아간다)
      if (isOpen && section === k && !sel) writes.push(update($, bandOpen, () => false))
      else {
        if (section !== k) writes.push(update($, drawerTab, () => k))
        if (!isOpen) writes.push(update($, bandOpen, () => true))
      }
      return Promise.all(writes)
    }
    const toggle = () => Promise.all([
      ...(sel ? [update($, selected, () => null)] : []),
      update($, bandOpen, v => !v),
    ])
    const openTask = async (key: string) => {
      await update($, selected, () => ({ kind: 'task', key }))
      void loadDetail($, cwd, cfg, key)
    }
    const openBoard = (index: number) => update($, selected, () => ({ kind: 'board', index }))
    const back = () => update($, selected, () => null)

    // ── 꾸밈 도구(흰 카드 · 얇은 둥근 테두리 알약 · 회색 빠른 말 띠)
    // 데스크톱 앱의 그리기 코드(12-08 확인): borderStyle 은 1px 선 + 둥근 모서리로 그리지만, 테두리가 있으면
    // 안쪽 여백(위아래 0.75rem·좌우 1rem)을 저절로 넣는다 — 그대로 두면 칸이 3줄 높이로 커진다.
    // 모드가 준 padding 이 그 뒤에 적용되므로 padding={0} 으로 덮고 얇게 다시 준다. 위아래 숫자 1 = 반 줄(.5lh).
    // 터미널은 테두리를 글자로 그려 위아래 한 줄씩 늘어나므로 테두리·바탕 없이 글자만 둔다.
    const isTerm = e.surface === 'terminal'
    const PAPER: Color = 'inverseText' // 흰 카드·흰 알약(밝은 테마 흰색, 어두운 테마 어두운 색)
    const tint = (alpha: 'faint' | 'soft'): string | undefined =>
      isTerm ? undefined : { faint: '#8080800f', soft: '#80808022' }[alpha]
    // 가리킴·누름 반응은 데스크톱 단추가 스스로 그린다: 글자 단추(plain)도 앱 단추라 높이·좌우 여백·둥근 모서리를 갖고,
    // 가리키면 그 안에 회색 알약을 띄운다. 칸(Box)에 가리킴을 또 넣으면 회색이 두 겹으로 보인다 — 넣지 않는다.
    /** 둥근 테두리 알약/묶음의 공통 꾸밈. accent = 강조색 테두리, inset = 묶음 안 칸이라 자기 여백을 칸에 맡김 */
    const framed = (opt: { accent?: boolean; inset?: boolean } = {}): Partial<BoxProps> => isTerm ? {} : {
      borderStyle: 'round',
      ...(opt.accent ? { borderColor: 'claude' as Color } : { borderDimColor: true }),
      padding: 0,
      // 위아래 0.5(=¼줄): 단추 높이가 글줄보다 커서 위아래로 조금 넘치는 만큼을 테두리 안에 담는다
      ...(opt.inset ? {} : { paddingX: 0, paddingY: 0.5 }),
      backgroundColor: PAPER,
    }
    /** 묶음 안 칸 하나의 여백(테두리 알약과 높이를 맞춘다 — 좌우는 단추 몫, 터미널은 단추가 여백이 없어 1칸) */
    const cell: Partial<BoxProps> = isTerm ? { paddingX: 1 } : { paddingX: 0, paddingY: 0.5 }
    /** 묶음 안 칸 사이 1px 세로줄 — 데스크톱은 아주 얇은 Box(폭 0.13ch ≈ 1px), 터미널은 │ 글자 */
    const divider = (key: string) => isTerm
      ? <Text key={key} dimColor>│</Text>
      : <Box key={key} width={0.13} backgroundColor="#80808038" />

    /** 작은 단추(칩) — 흰 바탕 둥근 테두리 알약. 누르면 입력창에 글을 채운다. 강조 = 그 줄에서 가장 많이 쓰는 것 하나. */
    const chip = (key: string, label: string, text: string, isStrong = false) => (
      <Box key={`box-${key}`} {...framed({ accent: isStrong })}>
        <Button key={key} label={label} plain onPress={() => fill(text)}>
          <Text color={isStrong ? 'claude' : 'text'}>{label}</Text>
        </Button>
      </Box>
    )
    /** 작은 막대 — 데스크톱은 가는 막대(폭 3칸·높이 1/4줄), 터미널은 ■■□ 글자 */
    const miniBar = (key: string, pct: number) => {
      const color = pct >= 75 ? meterTone(pct) : 'inactive'
      if (isTerm) {
        const lit = Math.max(pct > 0 ? 1 : 0, Math.min(3, Math.round(pct / 33)))
        return [<Text key={`${key}-on`} color={color}>{'■'.repeat(lit)}</Text>, <Text key={`${key}-off`} dimColor>{'□'.repeat(3 - lit)}</Text>]
      }
      return [
        <Box key={key} width={3} height={0.25} backgroundColor="#80808030">
          <Box key={`${key}-fill`} width={`${Math.max(4, Math.min(100, pct))}%`} height={0.25} backgroundColor={color} />
        </Box>,
      ]
    }
    /** 'Claude에게' 줄: 흐린 이름 + 칩들 */
    const askRow = (chips: RenderChildren[]) => (
      <Box flexDirection="row" flexWrap="wrap" gap="xs" alignItems="center">
        <Text size="caption" dimColor>Claude에게</Text>
        {chips}
      </Box>
    )

    // ── ① 윗줄: 펼침 손잡이 + 구분 단추 + 리소스 단추
    const segment = (s: { key: 'p' | 'r' | 's'; label: string }) => {
      const isOn = isOpen && section === s.key
      return (
        <Box key={`seg-${s.key}`} {...cell} backgroundColor={isOn ? tint('soft') : undefined}>
          <Button key={`sec-${s.key}`} label={s.label} plain onPress={() => openSection(s.key)}>
            <Text bold={isOn} color={isOn ? 'claude' : 'text'}>{s.label} </Text>
            <Text color={isOn ? 'claude' : 'text'}>{String(counts[s.key])}</Text>
          </Button>
        </Box>
      )
    }
    const limits = (m?.limits ?? []).filter(l => l.kind === 'five_hour' || l.kind === 'seven_day')
    const memPct = m?.memTotal && m.memUsed != null ? Math.round((m.memUsed / m.memTotal) * 100) : null
    const glance: { name: string; pct: number }[] = [
      ...limits.map(l => ({ name: l.kind === 'five_hour' ? '5시간' : '주간', pct: Math.round(l.percent) })),
      ...(m?.cpu != null ? [{ name: 'CPU', pct: m.cpu }] : []),
      ...(memPct != null ? [{ name: '메모리', pct: memPct }] : []),
    ]
    const isResOn = isOpen && section === 'm'
    const isTokOn = isOpen && section === 't'
    const top = (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
        <Box flexDirection="row" alignItems="center" gap="sm" flexShrink={0}>
          <Button key="drawer-toggle" label={isOpen ? '접기' : '펼치기'} plain onPress={toggle}>
            <Text color="claude">{isOpen ? '▼' : '▲'}</Text>
          </Button>
          {segs.length > 0 ? (
            <Box key="segs" flexDirection="row" overflow="hidden" {...framed({ inset: true })}>
              {segs.flatMap((x, i) => i === 0 ? [segment(x)] : [divider(`div-${x.key}`), segment(x)])}
            </Box>
          ) : (
            chip('setup-tasks', '일감 연결', SETUP_TASKS_PROMPT)
          )}
        </Box>
        <Box key="res-box" flexDirection="row" overflow="hidden" {...framed({ inset: true })}>
          <Box key="tok-label" {...cell} backgroundColor={isTokOn ? tint('soft') : undefined}>
            <Button key="sec-t" label="토큰" plain onPress={() => openSection('t')}>
              <Text bold={isTokOn} color={isTokOn ? 'claude' : 'inactive'}>토큰</Text>
            </Button>
          </Box>
          {divider('div-tok')}
          <Box key="res-label" {...cell} backgroundColor={isResOn ? tint('soft') : undefined}>
            <Button key="sec-m" label="리소스" plain onPress={() => openSection('m')}>
              <Text bold={isResOn} color={isResOn ? 'claude' : 'inactive'}>리소스</Text>
            </Button>
          </Box>
          {divider('div-res')}
          <Box key="res-glance" flexDirection="row" alignItems="center" paddingX={1} paddingY={isTerm ? 0 : 0.5}>
            {glance.length === 0 ? (
              <Text size="caption" dimColor>{m ? '값 없음' : '읽는 중…'}</Text>
            ) : glance.flatMap((g, i) => [
              <Text key={`g-name-${g.name}`} size="caption" dimColor>{`${i === 0 ? '' : '   '}${g.name} `}</Text>,
              ...miniBar(`g-bar-${g.name}`, g.pct),
              <Text key={`g-pct-${g.name}`} size="caption" color={g.pct >= 75 ? meterTone(g.pct) : undefined} dimColor={g.pct < 75}>{` ${g.pct}%`}</Text>,
            ])}
          </Box>
        </Box>
      </Box>
    )

    // ── 목록 한 줄(줄 전체가 단추)
    const taskRow = (i: TaskItem, tone: Tone) => {
      const { tag, title } = splitTag(i.summary)
      const due = i.due ? dueLabel(i.due, now) : null
      return (
        <Button key={`open-${i.key}`} plain onPress={() => openTask(i.key)}>
          <Text size="caption" color={tone}>▲ </Text>
          <Text dimColor tabular>{i.key}  </Text>
          <Text>{short(title, ROW_TITLE_MAX)}</Text>
          {due && <Text size="caption" color={due.tone ?? undefined} dimColor={!due.tone}>  {due.text}</Text>}
          {tag && <Text size="caption" color="inactive">  {tag}</Text>}
          {i.labels.map(l => <Text size="caption" color="merged">  {l}</Text>)}
          {i.isUnassigned && <Text size="caption" color="warning">  담당 없음</Text>}
        </Button>
      )
    }
    /** 현황판 한 줄 — 첫 칸이 제목, 둘째 칸을 옆에 흐리게 */
    const boardRow = (r: string[], index: number) => (
      <Button key={`board-${index}`} plain onPress={() => openBoard(index)}>
        <Text size="caption" color={boardTone(r.join(' '))}>▲ </Text>
        <Text dimColor={isPlaceholder(r[0] ?? '')}>{short(r[0] || '(빈 줄)', ROW_TITLE_MAX)}</Text>
        {r[1] && <Text size="caption" color="suggestion">  {short(r[1], 30)}</Text>}
      </Button>
    )

    /** 고른 목록 — 묶음 이름(곧 마감·그 밖 / 담당 있음·담당 없음)을 사이사이에, 처음엔 LIST_SHOW 줄만 */
    const listBody = (k: 'p' | 'r' | 's') => {
      const sorted = k !== 's' && (k === 'p' ? listDefs[0] : listDefs[1])?.sortByDue
      const entries: { group: string; el: RenderChildren }[] = k === 's'
        ? rows.map((r, idx) => ({ group: '', el: boardRow(r, idx) }))
        : lists[k].map(i => ({
          group: sorted ? (i.due && dueLabel(i.due, now).tone ? '곧 마감' : '그 밖') : (i.isUnassigned ? '담당 없음' : '담당 있음'),
          el: taskRow(i, LIST_TONE[k]),
        }))
      const isAll = all[k] ?? false
      const shown = isAll ? entries : entries.slice(0, LIST_SHOW)
      const out: RenderChildren[] = []
      let group = ''
      for (const it of shown) {
        if (it.group && it.group !== group) {
          group = it.group
          out.push(<Text size="caption" dimColor>{`   ${group}`}</Text>)
        }
        out.push(it.el)
      }
      const readAt = k === 's' ? b?.readAt ?? 0 : t?.readAt ?? 0
      const error = k === 's' ? b?.error : t?.error
      const label = segLabel(k)
      const askText = k === 's'
        ? `${conf.board?.file ?? '현황판'} 에서 끝났거나 멈춘 줄을 알려줘.`
        : `${sourceName} '${label}' 목록으로 오늘 할 순서를 급한 것부터 정해줘.`
      return (
        <Box flexDirection="column" gap="xs">
          <Box flexDirection="row" justifyContent="space-between" alignItems="center">
            {chip(`ask-${k}`, `${label} 묻기`, askText)}
            <Button key="refresh" plain dimColor onPress={() => (k === 's' ? refreshBoard($, cwd, cfg) : refreshTasks($, cwd, cfg))}>
              {k !== 's' && t?.isLoading ? '읽는 중…' : `${ago(now, readAt)} ↻`}
            </Button>
          </Box>
          {error && <Text size="caption" color="warning">{error}</Text>}
          {entries.length === 0 && !error && <Text size="caption" dimColor>   없음</Text>}
          {out}
          {entries.length > LIST_SHOW && (
            <Button key="more" plain dimColor onPress={() => update($, showAll, v => ({ ...v, [k]: !isAll }))}>
              {isAll ? '   접기 ▴' : `   모두 보기 ${entries.length - LIST_SHOW} ▾`}
            </Button>
          )}
        </Box>
      )
    }

    /** 상세 머리: ‹ 목록 … ◀ n / 전체 ▶ [열기 ↗] */
    const detailHead = (index: number, total: number, go: (to: number) => unknown, url?: string) => (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center">
        <Button key="back" plain dimColor onPress={back}>{`‹ ${segLabel(section)}`}</Button>
        <Box flexDirection="row" gap="sm" alignItems="center">
          {index >= 0 && total > 1 && <Button key="prev" plain dimColor label="앞 일감" onPress={() => go((index - 1 + total) % total)}>◀</Button>}
          {index >= 0 && <Text size="caption" dimColor tabular>{`${index + 1} / ${total}`}</Text>}
          {index >= 0 && total > 1 && <Button key="next" plain dimColor label="뒤 일감" onPress={() => go((index + 1) % total)}>▶</Button>}
          {url && <Link key="open-link" href={url} label={`${sourceName} ↗`} />}
        </Box>
      </Box>
    )

    const taskDetail = (key: string) => {
      const list = section === 'r' ? lists.r : lists.p
      const index = list.findIndex(x => x.key === key)
      const i = items.find(x => x.key === key)
      const { tag, title } = splitTag(i?.summary ?? '')
      const due = i?.due ? dueLabel(i.due, now) : null
      const d = det?.key === key ? det : null
      return (
        <Box flexDirection="column" gap="xs">
          {detailHead(index, list.length, to => { const n = list[to]; return n ? openTask(n.key) : undefined }, i?.url || undefined)}
          <Text bold>
            <Text size="caption" color={LIST_TONE[i?.list ?? 'p']}>▲ </Text>
            <Text dimColor>{key} </Text>
            {title || key}
          </Text>
          <Text size="caption">
            <Text dimColor>{i?.status ?? ''}</Text>
            {due && <Text color={due.tone ?? undefined}>{`   마감 ${due.text}`}</Text>}
            {tag && <Text color="inactive">{`   ${tag}`}</Text>}
            {(i?.labels ?? []).map(l => <Text color="merged">{`   ${l}`}</Text>)}
            {i?.isUnassigned && <Text color="warning">   담당 없음</Text>}
            {i?.parent && <Text dimColor>{`   상위 ${i.parent}`}</Text>}
          </Text>
          {d?.isLoading ? (
            <Text size="caption" dimColor>설명 불러오는 중…</Text>
          ) : d?.error ? (
            <Text size="caption" color="warning">{d.error}</Text>
          ) : (
            <Text size="caption" dimColor maxLines={3}>{d?.description ? plainDesc(d.description) : '설명이 없어요.'}</Text>
          )}
          {askRow([
            chip('ask-status', '지금 상태', `${key} 지금 어디까지 됐는지, 남은 일이 뭔지 알려줘.`, true),
            chip('ask-continue', '이어서 진행', `${key} 이어서 진행해줘. 끝나면 짧게 보고해줘.`),
            chip('ask-blocked', '막힌 곳', `${key} 막힌 곳과 내가 정해야 할 것을 정리해줘.`),
            chip('ask-free', '직접 묻기', `${key} `),
          ])}
        </Box>
      )
    }

    const boardDetail = (index: number) => {
      const r = rows[index]
      const file = conf.board?.file ?? '현황판'
      if (!r) return <Box flexDirection="column">{detailHead(-1, 0, () => undefined)}<Text size="caption" dimColor>그 줄이 표에서 없어졌어요.</Text></Box>
      const name = short(r[0] ?? '', 40)
      return (
        <Box flexDirection="column" gap="xs">
          {detailHead(index, rows.length, to => openBoard(to))}
          <Text bold><Text size="caption" color={boardTone(r.join(' '))}>▲ </Text>{r[0] || '(빈 줄)'}</Text>
          {r.slice(1).map((cellText, ci) => (
            <Text size="caption" maxLines={2}>
              <Text dimColor>{`${headers[ci + 1] ?? `칸 ${ci + 2}`}: `}</Text>
              <Text dimColor={isPlaceholder(cellText)}>{cellText || '—'}</Text>
            </Text>
          ))}
          {askRow([
            chip('ask-status', '지금 상태', `${file} 의 '${name}' 줄 작업이 지금 어디까지 됐는지 알려줘.`, true),
            chip('ask-continue', '이어서 진행', `${file} 의 '${name}' 줄 작업을 이어서 진행해줘.`),
            chip('ask-cleanup', '끝났으면 정리', `${file} 의 '${name}' 줄 작업이 끝났으면 그 줄을 지워줘.`),
          ])}
        </Box>
      )
    }

    /** 펼친 막대 하나 — 이름은 왼쪽 고정 폭, 막대는 남은 폭, 오른쪽에 읽는 글 */
    const bar = (key: string, name: string, value: number, max: number, text: string) => (
      <Box key={`bar-${key}`} flexDirection="row" gap="sm" alignItems="center">
        <Box width={6}><Text size="caption" dimColor>{name}</Text></Box>
        <Box flexGrow={1}>
          <Progress label={name} value={value} max={max} valueText={text} color={meterTone((value / max) * 100)} />
        </Box>
        <Text size="caption" dimColor>{text}</Text>
      </Box>
    )
    const resourceBody = () => {
      const bars: RenderChildren[] = []
      for (const l of limits) {
        const reset = resetLabel(l.resetsAt, l.kind)
        bars.push(bar(l.kind, l.kind === 'five_hour' ? '5시간' : '주간', l.percent, 100, `${Math.round(l.percent)}%${reset ? `, ${reset} 초기화` : ''}`))
      }
      if (m?.cpu != null) bars.push(bar('cpu', 'CPU', m.cpu, 100, `${m.cpu}%`))
      if (m?.memTotal != null && m.memUsed != null) bars.push(bar('mem', '메모리', m.memUsed, m.memTotal, `${m.memUsed} / ${m.memTotal}GB`))
      if (m?.diskTotal != null && m.diskUsed != null) {
        bars.push(bar('disk', '디스크', m.diskUsed, m.diskTotal, `${Math.round(m.diskTotal - m.diskUsed)}GB 남음`))
      }
      const facts = [
        m?.online === false ? '인터넷 끊김' : m?.pingMs != null ? `인터넷 ${Math.round(m.pingMs)}ms` : null,
        m?.sessions != null ? `세션 ${m.sessions}` : null,
        m?.servers != null ? `서버 ${m.servers}` : null,
        m && m.cpu == null && m.memTotal == null ? '컴퓨터 자원은 윈도우에서만 읽어요' : null,
      ].filter(Boolean).join('   ')
      return (
        <Box flexDirection="column" gap="xs">
          {bars.length > 0 ? bars : <Text size="caption" dimColor>아직 읽은 값이 없어요.</Text>}
          <Box flexDirection="row" justifyContent="space-between" alignItems="center">
            <Text size="caption" color={m?.online === false ? 'error' : undefined} dimColor={m?.online !== false}>{facts}</Text>
            <Button key="refresh" plain dimColor onPress={() => refreshMeters($)}>
              {m ? `${ago(now, m.readAt)} 읽음, 30초마다 ↻` : '↻'}
            </Button>
          </Box>
          {askRow([
            chip('ask-mem', '메모리 많이 쓰는 것', '메모리를 많이 쓰는 프로그램이 뭔지 확인해주고 줄일 방법 알려줘.', true),
            chip('ask-cpu', 'CPU 많이 쓰는 것', 'CPU를 많이 쓰는 프로그램이 뭔지 알려줘.'),
            chip('ask-servers', '열린 서버', '지금 열려 있는 개발 서버와 포트를 알려주고, 안 쓰는 것은 끌지 물어봐줘.'),
          ])}
        </Box>
      )
    }

    /** 토큰 칸: 대화창 채움·항목별 · 모델별 토큰 표 · 본 대화/하위 에이전트 · 예상 비용·캐시 */
    const tokenBody = () => {
      const tv = tokView
      const tl = tokTally
      const live = tl && (sessionNow === '' || tl.sessionId === sessionNow) ? tl : null
      const lines: RenderChildren[] = []
      if (tv?.tokens != null) {
        lines.push(bar('ctx', '대화창', tv.tokens, tv.window, `${fmtTokens(tv.tokens)} / ${fmtTokens(tv.window)} (${tv.percent ?? Math.round((tv.tokens / tv.window) * 100)}%)`))
      } else {
        lines.push(<Text key="ctx-none" size="caption" dimColor>대화창: 첫 응답이 오면 보여요.</Text>)
      }
      if (tv && tv.categories.length > 0) {
        lines.push(
          <Text key="ctx-cats" size="caption" dimColor>
            {tv.categories.map(c => `${c.name} ${fmtTokens(c.tokens)}`).join('  ·  ')}
          </Text>,
        )
      }
      // 모델별 표 — 숫자 칸은 같은 폭으로 맞춘다
      const COLS = ['입력', '출력', '캐시 읽기', '캐시 쓰기', '요청'] as const
      const row = (key: string, name: string, c: TokenCounts, isHead = false, isTotal = false) => (
        <Box key={`tok-row-${key}`} flexDirection="row" alignItems="center">
          <Box width={11}><Text size="caption" bold={isTotal} dimColor={isHead}>{name}</Text></Box>
          {[c.input, c.output, c.cacheRead, c.cacheWrite, c.requests].map((n, i) => (
            <Box key={`tok-${key}-${i}`} width={9} justifyContent="flex-end">
              <Text size="caption" tabular bold={isTotal} dimColor={isHead}>{isHead ? COLS[i] : i === 4 ? `${n}번` : fmtTokens(n)}</Text>
            </Box>
          ))}
        </Box>
      )
      if (live && live.models.length > 0) {
        const total = live.models.reduce<TokenCounts>((a, m) => ({
          requests: a.requests + m.requests, input: a.input + m.input, output: a.output + m.output,
          cacheRead: a.cacheRead + m.cacheRead, cacheWrite: a.cacheWrite + m.cacheWrite,
        }), ZERO)
        lines.push(
          <Box key="tok-table" flexDirection="column">
            {row('head', '모델', ZERO, true)}
            {live.models.map(mo => row(mo.model, modelLabel(mo.model), mo))}
            {live.models.length > 1 ? row('total', '합계', total, false, true) : null}
          </Box>,
        )
        const sub = live.sub.requests > 0
          ? `하위 에이전트 몫: 출력 ${fmtTokens(live.sub.output)} · 입력(캐시 포함) ${fmtTokens(live.sub.input + live.sub.cacheRead + live.sub.cacheWrite)} · ${live.sub.requests}번`
          : '하위 에이전트: 아직 안 씀'
        lines.push(<Text key="tok-sub" size="caption" dimColor>{sub}</Text>)
      } else {
        lines.push(<Text key="tok-empty" size="caption" dimColor>이 세션의 모델별 토큰: 작업대가 켜진 뒤 첫 응답부터 세요.</Text>)
      }
      const cacheLeft = tv?.cacheExpiresAt != null ? tv.cacheExpiresAt - now : 0
      const facts = [
        tv?.costUsd != null ? `예상 비용 $${tv.costUsd.toFixed(2)}${tv.hasUnknownPrice ? '(값 모르는 모델 섞임)' : ''} — 추정치, 구독 한도 안은 따로 청구되지 않아요` : null,
        cacheLeft > 0 ? `캐시 ${Math.max(1, Math.round(cacheLeft / 60_000))}분 남음` : tv ? '캐시 식음' : null,
      ].filter(Boolean).join('   ')
      return (
        <Box flexDirection="column" gap="xs">
          {lines}
          <Box flexDirection="row" justifyContent="space-between" alignItems="center">
            <Text size="caption" dimColor>{facts}</Text>
            <Button key="tok-refresh" plain dimColor onPress={() => refreshTokens($)}>
              {tv ? `${ago(now, tv.readAt)} 읽음 ↻` : '↻'}
            </Button>
          </Box>
          {live ? <Text size="caption" dimColor>{`세기 시작 ${ago(now, live.since)} — /clear 하면 처음부터`}</Text> : null}
          {askRow([
            chip('ask-tok-where', '토큰 많이 쓴 곳', '이 세션에서 토큰을 많이 쓴 곳이 어디인지 /context 기준으로 쉽게 알려 주고, 줄일 방법도 알려줘.', true),
            chip('ask-tok-compact', '대화 줄이기', '/compact'),
          ])}
        </Box>
      )
    }

    const body = !isOpen ? null
      : section === 't' ? tokenBody()
      : section === 'm' ? resourceBody()
      : sel?.kind === 'task' ? taskDetail(sel.key)
      : sel?.kind === 'board' ? boardDetail(sel.index)
      : section === 's' || section === 'p' || section === 'r' ? listBody(section)
      : null

    // ── ② 빠른 말 줄(옅은 회색 띠로 위 칸과 가른다): 이름표 + 갈래 탭 + 말 단추 + [설정]
    const groups = conf.quick.groups
    const current = groups.some(g => g.key === quickTab) ? quickTab : (groups[0]?.key ?? '')
    const actions = conf.quick.actions.filter(a => a.group === current)
    const quick = (
      <Box key="quick-zone" flexDirection="row" flexWrap="wrap" gap="xs" alignItems="center" paddingX={1} paddingY={isTerm ? 0 : 1} backgroundColor={tint('faint')}>
        <Text size="caption" dimColor>빠른 말 </Text>
        {conf.quick.actions.length === 0 ? (
          chip('setup-quick', '내 대화로 빠른 말 만들기', SETUP_QUICK_PROMPT, true)
        ) : (
          [
            groups.length > 1 && (
              <Box key="qtabs" flexDirection="row" alignItems="center">
                {groups.map(g => {
                  const isOn = g.key === current
                  return (
                    <Box key={`qtab-box-${g.key}`} {...(isOn ? framed() : cell)}>
                      <Button key={`tab-${g.key}`} label={g.label} plain onPress={() => update($, bandTab, () => g.key)}>
                        <Text color={isOn ? 'text' : 'inactive'}>{g.label}</Text>
                      </Button>
                    </Box>
                  )
                })}
              </Box>
            ),
            <Text key="quick-space" size="caption" dimColor> </Text>,
            ...actions.map((a, i) => chip(`quick-${a.key}`, a.label, a.text, i === 0)),
          ]
        )}
        <Box key="quick-gap" flexGrow={1} />
        <Button key="setup-all" label="설정" plain dimColor onPress={() => fill(SETUP_ALL_PROMPT)}>
          <Text size="caption" color="inactive">설정</Text>
        </Button>
      </Box>
    )

    // 흰 카드 하나에 위(일감·리소스)와 아래(빠른 말 띠)를 담고, 둘 사이에 1px 가로줄(높이 0.07줄)
    const band = (
      <Box key="desk-card" flexDirection="column" overflow="hidden" {...framed({ inset: true })}>
        <Box key="desk" flexDirection="column" gap="xs" paddingX={1} paddingY={isTerm ? 0 : 1}>
          {top}
          {body}
        </Box>
        {!isTerm && <Box key="desk-rule" height={0.07} backgroundColor="#80808026" />}
        {quick}
      </Box>
    )

    return isEmptyTree(below) ? band : (
      <Box flexDirection="column">
        {band}
        {below}
      </Box>
    )
  }).catch(($, e, next) => next(e)) // 서랍이 깨져도 다른 모드 띠와 입력창은 그대로
}
