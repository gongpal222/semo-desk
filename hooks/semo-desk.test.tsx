// semo-desk 시험: 설정 검사, push 검사 규칙, 현황판 표·Jira·GitHub 결과 읽기, 입력창 위 서랍 그리기·설정 도구
import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import {
  addUsage, boardTone, DEFAULT_CONFIG, dueLabel, fmtTokens, isOffPath, modelLabel, normalizeConfig, parseBoard, parseGitHub,
  parseJira, parseStats, plainDesc, pushConcerns, resetLabel, short, sortByDue, splitTag,
} from './register'

const KST = 9 * 3_600_000

test('처음 설정에는 회사·컴퓨터에 묶인 값이 없다(일감·현황판·빠른 말 비어 있음)', async () => {
  expect(DEFAULT_CONFIG.tasks).toBe(null)
  expect(DEFAULT_CONFIG.board).toBe(null)
  expect(DEFAULT_CONFIG.quick.actions).toEqual([])
  expect(DEFAULT_CONFIG.offPaths).toEqual([])
  expect(normalizeConfig(undefined)).toEqual({ config: DEFAULT_CONFIG, errors: [] })
})

test('설정 검사: 틀린 칸은 버리고 까닭을 알려 준다', async () => {
  const jiraNoSite = normalizeConfig({ tasks: { source: 'jira', lists: [{ label: '진행', query: 'x' }] } })
  expect(jiraNoSite.config.tasks).toBe(null)
  expect(jiraNoSite.errors.join(' ')).toMatch(/site/)

  const jira = normalizeConfig({ tasks: { source: 'jira', jira: { site: 'https://acme.atlassian.net/' }, lists: [{ label: '진행 중', query: 'a' }, { label: '검토', query: 'b' }, { label: '셋째', query: 'c' }] } })
  expect(jira.config.tasks?.jira?.site).toBe('acme.atlassian.net')
  expect(jira.config.tasks?.lists.length).toBe(2)

  const gh = normalizeConfig({ tasks: { source: 'github', github: { repo: 'me/app' }, lists: [{ label: '할 일', query: 'is:open' }] } })
  expect(gh.config.tasks).toEqual({ source: 'github', github: { repo: 'me/app' }, lists: [{ label: '할 일', query: 'is:open', sortByDue: false }] })

  const quick = normalizeConfig({ quick: { groups: [{ key: 'a', label: '가' }], actions: [{ group: 'a', key: 'n', label: '다음', text: '다음 해줘' }, { group: 'zz', key: 'x', label: '엑스', text: 'x' }] } })
  expect(quick.config.quick.actions.map(a => a.key)).toEqual(['n'])
  expect(quick.errors.join(' ')).toMatch(/1개를 뺐어요/)

  const off = normalizeConfig({ offPaths: ['[', String.raw`night[\\/]`] })
  expect(off.config.offPaths).toEqual([String.raw`night[\\/]`])
  expect(off.errors.length).toBe(1)

  expect(normalizeConfig({ board: { file: 'a/b.md' } }).config.board).toBe(null)
  expect(normalizeConfig({ board: { file: 'BOARD.md' } }).config.board).toEqual({ file: 'BOARD.md', label: '현황판' })
})

test('끄는 폴더: 설정한 정규식에 맞는 작업 폴더만', async () => {
  const offPaths = [String.raw`^[a-z]:[\\/]users[\\/][^\\/]+[\\/]night([\\/]|$)`]
  expect(isOffPath(String.raw`C:\Users\me\night`, offPaths)).toBe(true)
  expect(isOffPath('c:/users/me/night/sub', offPaths)).toBe(true)
  expect(isOffPath(String.raw`C:\Users\me\Documents\night`, offPaths)).toBe(false)
  expect(isOffPath(String.raw`C:\Users\me\night-old`, offPaths)).toBe(false)
  expect(isOffPath('anything', [])).toBe(false)
})

test('push 검사(기본 설정): 보호 가지(main·master)·덮어 올리기만 묻는다', async () => {
  expect(pushConcerns('git push origin feat/x')).toEqual([])
  expect(pushConcerns('git status; git log --oneline -3')).toEqual([])
  expect(pushConcerns('git push origin')).toEqual([]) // 기본은 가지 없는 push 를 묻지 않음
  expect(pushConcerns('git push origin main').join(' ')).toMatch(/보호 가지\(main\)/)
  expect(pushConcerns('git push origin dev:master').join(' ')).toMatch(/보호 가지\(master\)/)
  expect(pushConcerns('git push origin HEAD:refs/heads/main').join(' ')).toMatch(/보호 가지/)
  expect(pushConcerns('git push --force origin feat/x').join(' ')).toMatch(/덮어/)
  expect(pushConcerns('git push origin +feat/x').join(' ')).toMatch(/덮어/)
  expect(pushConcerns('git push origin feat/main-menu')).toEqual([]) // main 비슷한 이름은 main 이 아니다
})

test('push 검사(내 설정): 보호 가지·덧붙일 말·가지 없는 push', async () => {
  const guard = { protectedBranches: ['production'], protectedNote: '운영에 자동 배포돼요.', askNoBranch: true }
  expect(pushConcerns('git push origin main', guard)).toEqual([])
  expect(pushConcerns('git push origin production', guard).join(' ')).toMatch(/production.*운영에 자동 배포/)
  expect(pushConcerns('git -C app push', guard).join(' ')).toMatch(/가지 이름/)
  expect(pushConcerns('git push origin main', { protectedBranches: [], protectedNote: '', askNoBranch: false })).toEqual([])
})

test('현황판: 파일의 첫 마크다운 표를 머리줄과 줄로 읽는다', async () => {
  const md = [
    '# 현황',
    '| 작업 | 가지 | 상태 |',
    '|:---|---|---|',
    '| **로그인** 고침 | `fix/a` | 시작 |',
    '',
    '| 다른 | 표 |',
  ].join('\n')
  expect(parseBoard(md)).toEqual({ headers: ['작업', '가지', '상태'], rows: [['로그인 고침', 'fix/a', '시작']] })
})

test('Jira 결과 글에서 일감과 다음 쪽 표를 꺼낸다(담당자 없으면 담당 없음)', async () => {
  const text = JSON.stringify({
    issues: {
      nodes: [{
        key: 'ABC-1',
        fields: {
          summary: '가', status: { name: '진행 중' }, labels: ['급함'], duedate: '2026-12-28',
          issuetype: { name: '스토리' }, parent: { key: 'ABC-9', fields: { summary: '묶음' } }, assignee: null,
        },
      }],
      pageInfo: { hasNextPage: true, endCursor: 'abc' },
    },
  })
  expect(parseJira(text, 'p', 'acme.atlassian.net')).toEqual({
    items: [{
      key: 'ABC-1', summary: '가', status: '진행 중', url: 'https://acme.atlassian.net/browse/ABC-1', list: 'p',
      isUnassigned: true, type: '스토리', labels: ['급함'], due: '2026-12-28', parent: 'ABC-9 묶음',
    }],
    nextToken: 'abc',
  })
  let message = ''
  try {
    parseJira('Error: result exceeds maximum allowed tokens', 'p', 'x')
  } catch (err) {
    message = err instanceof Error ? err.message : ''
  }
  expect(message).toMatch(/^Error: result/)
})

test('GitHub 이슈 목록(gh --json)을 일감으로', async () => {
  const out = JSON.stringify([
    { number: 7, title: '[버그] 로그인', state: 'OPEN', url: 'https://github.com/me/app/issues/7', labels: [{ name: 'doing' }], assignees: [], milestone: { title: 'v1', dueOn: '2026-12-20T00:00:00Z' } },
  ])
  expect(parseGitHub(out, 'r')).toEqual([{
    key: '#7', summary: '[버그] 로그인', status: 'OPEN', url: 'https://github.com/me/app/issues/7', list: 'r',
    isUnassigned: true, type: '', labels: ['doing'], due: '2026-12-20', parent: 'v1',
  }])
})

test('꾸밈 도우미: 상태 점 색과 제목 꼬리표', async () => {
  expect(boardTone('시작')).toBe('suggestion')
  expect(boardTone('done')).toBe('success')
  expect(boardTone('⚠ 기다림')).toBe('warning')
  expect(splitTag('[보안] 본인확인 길')).toEqual({ tag: '보안', title: '본인확인 길' })
  expect(splitTag('꼬리표 없음')).toEqual({ tag: null, title: '꼬리표 없음' })
})

test('마감일: 지남은 빨강, 3일 안은 주황(시간대 기준)', async () => {
  const now = Date.UTC(2026, 11, 8)
  expect(dueLabel('2026-12-07', now, KST)).toEqual({ text: '12/7 지남', tone: 'error' })
  expect(dueLabel('2026-12-10', now, KST)).toEqual({ text: '12/10', tone: 'warning' })
  expect(dueLabel('2026-12-28', now, KST)).toEqual({ text: '12/28', tone: null })
})

test('마감 정렬: 지남·3일 안이 맨 위, 나머지는 받은 순서', async () => {
  const now = Date.UTC(2026, 11, 8)
  const mk = (key: string, due: string | null) => ({
    key, summary: key, status: '', url: '', list: 'p' as const, isUnassigned: false, type: '', labels: [], due, parent: null,
  })
  const sorted = sortByDue([mk('A', null), mk('B', '2026-12-28'), mk('C', '2026-12-10'), mk('D', '2026-12-07')], now, KST)
  expect(sorted.map(i => i.key)).toEqual(['D', 'C', 'A', 'B'])
})

test('자원 읽기: disk-band 스크립트의 JSON 을 GB·개수로', async () => {
  const out = '{"disk":{"total":989409046528,"free":544847958016},"mem":{"total":33756008448,"free":10833215488},"sessions":6,"ports":[3000,5432],"online":true,"pingMs":6,"cpu":11.4}'
  expect(parseStats(out)).toEqual({
    cpu: 11, memTotal: 31.4, memUsed: 21.3, diskTotal: 921.5, diskUsed: 414,
    online: true, pingMs: 6, sessions: 6, servers: 2,
  })
  expect(parseStats('').cpu).toBe(null)
  expect(parseStats('{"online":false,"pingMs":0}').pingMs).toBe(null)
})

test('한도 초기화 시각은 시간대 기준', async () => {
  expect(resetLabel('2026-12-08T06:00:00Z', 'five_hour', KST)).toBe('15:00')
  expect(resetLabel('2026-12-12T06:00:00Z', 'seven_day', KST)).toBe('12/12 15:00')
  expect(resetLabel(null, 'five_hour')).toBe('')
})

test('긴 제목은 잘라 말줄임 · 설명은 꾸밈을 벗겨 한 줄로', async () => {
  expect(short('가나다라마', 3)).toBe('가나…')
  expect(short('가나', 3)).toBe('가나')
  expect(plainDesc('## 할 일\n- **첫째** `코드`\n- [링크](https://x)')).toBe('할 일 · 첫째 코드 · 링크')
})

test('끄는 폴더에서 연 세션은 보호 가지 push 도 묻지 않고 통과', async ($, on) => {
  mock.store(on, { config: { offPaths: [String.raw`[\\/]night$`] } })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
  await $.session.start({ cwd: String.raw`C:\Users\me\night`, surface: null, isInteractive: false })
  const r = await $.tool.call({ tool: 'Bash', command: 'git push origin main' })
  expect(r.deny).toBe(undefined)
  expect(r.isError).toBe(undefined)
})

/** 서랍 시험 공통: 쓴 값을 다시 돌려주는 작은 $.state 저장소(흉내라 엔진이 다시 그려 주지 않는다 — 누른 뒤 ui.redraw()) */
function fakeState(on: Parameters<TestBody>[1], seed: Record<string, [string, unknown]>) {
  const kept = new Map<string, unknown>(Object.entries(seed).map(([k, [shape, value]]) => [k, { shape, value }]))
  let version = 1
  on('state.get', (_, e) => {
    const key = (e as { key?: string }).key ?? ''
    return { value: kept.has(key) ? { value: kept.get(key), version } : { value: undefined, version: 0 } }
  })
  on('state.set', (_, e) => {
    const w = e as { key?: string; value?: unknown }
    kept.set(w.key ?? '', w.value)
    version += 1
    return { value: { isSet: true as const, version } }
  })
  return kept
}

const BAND = {
  plugin: 'semo-desk',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 100, scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

/** 시험용 설정: Jira 목록 둘 + 빠른 말 두 갈래 */
const SAMPLE = normalizeConfig({
  tasks: { source: 'jira', jira: { site: 'acme.atlassian.net' }, lists: [{ label: '진행 중', query: 'a', sortByDue: true }, { label: '검토 중', query: 'b' }] },
  quick: {
    groups: [{ key: 'work', label: '일' }, { key: 'tidy', label: '정리' }],
    actions: [
      { group: 'work', key: 'next', label: '다음', text: '다음 우선순위 일 진행해줘.' },
      { group: 'work', key: 'go', label: '진행', text: '권장한 대로 진행해줘.' },
      { group: 'tidy', key: 'tldr', label: '세 줄 요약', text: '지금까지 한 일을 세 줄로 요약해 줘.' },
    ],
  },
}).config

test('처음 깐 서랍: 모든 화면에서 [내 대화로 빠른 말 만들기]·[설정]이 보이고([일감 연결] 단추는 없음) Claude 에게 맡긴다', async ($, on) => {
  on('state.get', () => ({ value: { value: undefined, version: 0 } }))
  on('clock.now', () => ({ value: 0 }))
  let filled = ''
  on('prompt.fill', (_, e) => {
    filled = (e as { text: string }).text
    return { isFilled: true }
  })
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ key: 'setup-tasks' })).toBeFalsy()
    expect(await ui.find({ key: 'setup-quick' })).toBeTruthy()
    expect(await ui.find({ key: 'setup-all' })).toBeTruthy()
    expect(await ui.find({ key: 'sec-p' })).toBeFalsy()
    await ui.unmount()
  }
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'setup-quick' })
  expect(filled).toMatch(/\.jsonl/)
  expect(filled).toMatch(/desk_config_set/)
  await ui.press({ key: 'setup-all' })
  expect(filled).toMatch(/desk_config_get/)
  expect(filled).toMatch(/Jira.*GitHub/)
  await ui.unmount()
})

test('서랍: 구분 단추로 펼치고, 줄을 누르면 상세 — 상세의 Claude에게 단추는 그 번호로 묻는다', async ($, on) => {
  const issue = {
    key: 'ABC-7', summary: '로그인 고침', status: '진행 중', url: 'https://acme.atlassian.net/browse/ABC-7', list: 'p',
    isUnassigned: true, type: '스토리', labels: ['급함'], due: '2026-12-09', parent: null,
  }
  const kept = fakeState(on, {
    config: ['config-1', SAMPLE],
    tasks: ['tasks-1', { items: [issue], readAt: 1, isLoading: false }],
  })
  on('clock.now', () => ({ value: Date.UTC(2026, 11, 8) }))
  on('mcp.call', () => ({ value: { isError: true, content: [{ type: 'text', text: 'Error: 시험' }] } }))
  let filled = ''
  on('prompt.fill', (_, e) => {
    filled = (e as { text: string }).text
    return { isFilled: true }
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^진행 중 $/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^검토 중 $/ })).toBeTruthy()
  expect(await ui.find({ key: 'open-ABC-7' })).toBeFalsy()
  await ui.press({ key: 'sec-p' })
  await ui.redraw()
  expect(await ui.find({ key: 'open-ABC-7' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /곧 마감/ })).toBeTruthy()
  await ui.press({ key: 'open-ABC-7' })
  await ui.redraw()
  expect(JSON.stringify(kept.get('selected'))).toContain('"key":"ABC-7"')
  expect(await ui.find({ type: 'Text', text: /1 \/ 1/ })).toBeTruthy()
  await ui.press({ key: 'ask-status' })
  expect(filled).toMatch(/^ABC-7 지금 어디까지/)
  // ‹ 목록 → 다시 목록, 같은 구분 단추를 다시 누르면 접힘
  await ui.press({ key: 'back' })
  await ui.redraw()
  expect(await ui.find({ key: 'open-ABC-7' })).toBeTruthy()
  await ui.press({ key: 'sec-p' })
  await ui.redraw()
  expect(await ui.find({ key: 'open-ABC-7' })).toBeFalsy()
  await ui.unmount()
})

test('서랍: 리소스 한눈 숫자와 펼친 막대 · 빠른 말 탭과 단추', async ($, on) => {
  const meters = {
    limits: [{ kind: 'five_hour', percent: 3, resetsAt: null }, { kind: 'seven_day', percent: 9, resetsAt: null }],
    cpu: 12, memUsed: 7, memTotal: 16, diskUsed: 192, diskTotal: 250,
    online: true, pingMs: 6, sessions: 4, servers: 0, readAt: 1,
  }
  fakeState(on, { config: ['config-1', SAMPLE], meters: ['meters-2', meters] })
  on('clock.now', () => ({ value: 61_000 }))
  let filled = ''
  on('prompt.fill', (_, e) => {
    filled = (e as { text: string }).text
    return { isFilled: true }
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '5시간 ' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: ' 12%' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: ' 44%' })).toBeTruthy()
  await ui.press({ key: 'sec-m' })
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: '58GB 남음' })).toBeTruthy()
  await ui.press({ key: 'ask-mem' })
  expect(filled).toMatch(/메모리를 많이 쓰는/)
  await ui.press({ key: 'sec-m' })
  await ui.redraw()
  expect(await ui.find({ key: 'ask-mem' })).toBeFalsy()
  // 빠른 말: 처음 탭 = 첫 갈래
  await ui.press({ key: 'quick-next' })
  expect(filled).toMatch(/다음 우선순위/)
  expect(await ui.find({ key: 'quick-tldr' })).toBeFalsy()
  await ui.press({ key: 'tab-tidy' })
  await ui.redraw()
  await ui.press({ key: 'quick-tldr' })
  expect(filled).toMatch(/세 줄로 요약/)
  await ui.unmount()
})

test('설정 도구: 저장하면 서랍 설정이 바뀌고, 틀린 칸은 까닭을 돌려준다', async ($, on) => {
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.list', () => ({ value: [] }))
  await $.session.start({ cwd: String.raw`C:\work`, surface: null, isInteractive: false })
  const r = await $.tool.call({
    tool: 'mcp__semo-desk__desk_config_set',
    quick: { groups: [{ key: 'a', label: '가' }], actions: [{ group: 'a', key: 'n', label: '다음', text: '다음 해줘' }] },
    guard: { protectedBranches: ['release'] },
    tasks: { source: 'jira', lists: [{ label: 'x', query: 'y' }] },
  } as never)
  // 등록한 도구의 result 는 글이어야 엔진이 받는다(객체면 실제 세션에서 output shape 오류)
  expect(typeof (r as { result?: unknown }).result).toBe('string')
  const text = JSON.stringify(r)
  expect(text).toMatch(/site/)
  expect(text).toMatch(/release/)
  const got = await $.tool.call({ tool: 'mcp__semo-desk__desk_config_get' } as never)
  expect(typeof (got as { result?: unknown }).result).toBe('string')
  expect(JSON.stringify(got)).toMatch(/다음 해줘/)
})

test('토큰 합계: 모델별·본 대화/하위 에이전트로 더하고, 세션이 바뀌면 처음부터', async () => {
  const u = (model: string, input: number, output: number) => ({ model, input_tokens: input, output_tokens: output, cache_read_input_tokens: 100, cache_creation_input_tokens: 10 })
  let t = addUsage(null, 's1', 5, u('claude-opus-5-5', 3, 40), false)
  t = addUsage(t, 's1', 6, u('claude-opus-5-5', 2, 60), false)
  t = addUsage(t, 's1', 7, u('claude-haiku-5-5', 1, 5), true)
  expect(t.since).toBe(5)
  expect(t.models.map(m => [m.model, m.requests, m.input, m.output, m.cacheRead, m.cacheWrite])).toEqual([
    ['claude-opus-5-5', 2, 5, 100, 200, 20],
    ['claude-haiku-5-5', 1, 1, 5, 100, 10],
  ])
  expect(t.main.requests).toBe(2)
  expect(t.sub).toEqual({ requests: 1, input: 1, output: 5, cacheRead: 100, cacheWrite: 10 })
  const fresh = addUsage(t, 's2', 9, u('claude-opus-5-5', 1, 1), false)
  expect(fresh.since).toBe(9)
  expect(fresh.models.length).toBe(1)
  expect(fresh.sub.requests).toBe(0)
})

test('토큰 글: 만·억 단위와 모델 짧은 이름', async () => {
  expect(fmtTokens(9876)).toBe('9,876')
  expect(fmtTokens(12_345)).toBe('1.2만')
  expect(fmtTokens(1_000_000)).toBe('100만')
  expect(fmtTokens(345_000_000)).toBe('3.5억')
  expect(modelLabel('claude-opus-5-5')).toBe('Opus 5.5')
  expect(modelLabel('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5')
  expect(modelLabel('claude-opus-4-20250514')).toBe('Opus 4')
  expect(modelLabel('gpt-x')).toBe('gpt-x')
})

test('서랍: 토큰 칸 — 대화창 막대·모델별 표·하위 에이전트 몫·예상 비용', async ($, on) => {
  const tally = {
    sessionId: 's1', since: 1_000,
    models: [{ model: 'claude-opus-5-5', requests: 3, input: 1_200, output: 45_000, cacheRead: 2_000_000, cacheWrite: 80_000 }],
    main: { requests: 2, input: 1_000, output: 40_000, cacheRead: 1_500_000, cacheWrite: 60_000 },
    sub: { requests: 1, input: 200, output: 5_000, cacheRead: 500_000, cacheWrite: 20_000 },
  }
  const view = {
    tokens: 123_000, window: 1_000_000, percent: 12,
    categories: [{ name: '대화 내용', tokens: 90_000 }, { name: '기본 도구', tokens: 15_000 }],
    costUsd: 1.234, hasUnknownPrice: false, cacheExpiresAt: 61_000 + 4 * 60_000, readAt: 1_000,
  }
  fakeState(on, { config: ['config-1', DEFAULT_CONFIG], tally: ['tally-1', tally], tokenView: ['tview-1', view], bandOpen: ['open-2', true], drawerTab: ['dtab-1', 't'] })
  on('clock.now', () => ({ value: 61_000 }))
  on('session.id', () => ({ value: 's1' }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1_000_000 }, rateLimits: [] } }))
  let filled = ''
  on('prompt.fill', (_, e) => {
    filled = (e as { text: string }).text
    return { isFilled: true }
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ key: 'sec-t' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: 'Opus 5.5' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: '4.5만' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /대화 내용 9만/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /하위 에이전트 몫: 출력 5,000/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /예상 비용 \$1\.23.*캐시 4분 남음/ })).toBeTruthy()
  await ui.press({ key: 'ask-tok-compact' })
  expect(filled).toBe('/compact')
  await ui.unmount()
})
