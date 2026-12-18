// semo-desk 모드가 세션 상태($.state)에 두는 값들의 꼴.
// 서랍이 그릴 때 읽고, 타이머·단추·설정 도구가 고쳐 쓴다.

/** 현황판 표(마크다운 표가 든 파일)를 마지막으로 읽은 결과 */
export type Board = {
  /** 찾은 파일 경로 — 못 찾았으면 null */
  path: string | null
  /** 표 머리줄 칸 이름들 */
  headers: string[]
  /** 줄마다 칸 글(꾸밈을 벗긴 것) */
  rows: string[][]
  /** 읽은 시각(ms) */
  readAt: number
  error?: string
}

/** 일감 한 건(Jira 일감·GitHub 이슈 공통, 목록에 쓰는 만큼만) */
export type TaskItem = {
  /** 'ABC-12' · '#34' */
  key: string
  summary: string
  /** 공급원의 상태 이름(Jira 상태 · GitHub OPEN/CLOSED) */
  status: string
  url: string
  /** 어느 목록에서 왔는가('p' 첫째 · 'r' 둘째) */
  list: 'p' | 'r'
  /** 담당자가 없는 일감 */
  isUnassigned: boolean
  /** 일감 종류(스토리·작업·버그) — 모르면 '' */
  type: string
  labels: string[]
  /** 마감일 'YYYY-MM-DD' — 없으면 null */
  due: string | null
  /** 상위 묶음('ABC-9 묶음 이름' · 마일스톤 이름) — 없으면 null */
  parent: string | null
}

/** 일감 목록을 마지막으로 읽은 결과 */
export type Tasks = {
  items: TaskItem[]
  readAt: number
  isLoading: boolean
  error?: string
}

/** 상세 화면에 띄운 것 — 없으면 목록 */
export type Selected =
  | { kind: 'task'; key: string }
  | { kind: 'board'; index: number }

/** 상세 화면용으로 따로 불러온 일감 설명 */
export type TaskDetail = {
  key: string
  description: string
  updated: string
  isLoading: boolean
  error?: string
}

/** 계기판: 플랜 사용량(5시간·7일 한도)과 이 컴퓨터 자원 */
export type Meters = {
  /** 한도 창마다 쓴 비율 — Claude 응답이 한 번도 없었으면 빈 배열 */
  limits: { kind: string; percent: number; resetsAt: string | null }[]
  /** CPU 사용률 % — 못 읽었으면 null(윈도우가 아니면 자원 값은 모두 null) */
  cpu: number | null
  memUsed: number | null
  memTotal: number | null
  diskUsed: number | null
  diskTotal: number | null
  online: boolean | null
  pingMs: number | null
  /** 이 PC 에서 도는 Claude Code 세션 수 */
  sessions: number | null
  /** 개발 서버(node·python 등)가 연 포트 수 */
  servers: number | null
  readAt: number
}

/** 토큰 수 네 가지(응답마다 API 가 알려 준 값) */
export type TokenCounts = {
  /** 응답 횟수 */
  requests: number
  /** 캐시를 거치지 않은 입력 */
  input: number
  output: number
  /** 캐시에서 읽은 입력 */
  cacheRead: number
  /** 캐시에 새로 쓴 입력 */
  cacheWrite: number
}

/** 이 세션에서 작업대가 응답마다 더해 온 토큰 — 세션 id 가 바뀌면(/clear 등) 처음부터 */
export type TokenTally = {
  sessionId: string
  /** 세기 시작한 시각(ms) */
  since: number
  /** 모델별 합계(많이 쓴 순이 아니라 처음 쓴 순) */
  models: ({ model: string } & TokenCounts)[]
  /** 본 대화 몫 */
  main: TokenCounts
  /** 하위 에이전트 몫 */
  sub: TokenCounts
}

/** 토큰 칸에 보일 대화창·비용·캐시 — 답이 끝날 때와 토큰 칸을 열 때 읽는다 */
export type TokenView = {
  /** 마지막 응답이 읽은 입력 토큰 — 첫 응답 전이면 null */
  tokens: number | null
  /** 모델의 대화창 크기 */
  window: number
  percent: number | null
  /** 대화창을 차지한 항목(큰 순, 추정치) */
  categories: { name: string; tokens: number }[]
  /** 예상 비용(달러, 추정) — 기록이 없으면 null */
  costUsd: number | null
  hasUnknownPrice: boolean
  /** 캐시가 살아 있으면 식는 시각(ms) — 아니면 null */
  cacheExpiresAt: number | null
  readAt: number
}

/** 일감 목록 하나(구분 단추 하나) */
export type TaskList = {
  /** 구분 단추 이름(예: '진행 중') */
  label: string
  /** Jira = JQL, GitHub = 이슈 검색어(예: 'is:open assignee:@me label:doing') */
  query: string
  /** 마감 가까운 것을 위로 올릴지 */
  sortByDue?: boolean
}

/** 설치한 사람마다 다른 설정 — 모드 저장소($.store 'config')에 두고, 설정 도구로 Claude 가 고친다 */
export type DeskConfig = {
  version: 1
  /** 일감 칸 — null 이면 없음 */
  tasks: null | {
    source: 'jira' | 'github'
    /** 목록 1~2개 */
    lists: TaskList[]
    /** Jira: 사이트 주소(예: 'acme.atlassian.net'), MCP 서버 이름(비우면 Atlassian 연결을 찾아 씀) */
    jira?: { site: string; server?: string }
    /** GitHub: 저장소 'owner/name'(비우면 작업 폴더의 저장소) */
    github?: { repo?: string }
  }
  /** 현황판 칸 — 작업 폴더에서 위로 올라가며 찾을 마크다운 표 파일. null 이면 없음 */
  board: null | { file: string; label: string }
  /** 빠른 말 단추 — 갈래(탭)와 단추. 비어 있으면 '빠른 말 만들기' 단추만 */
  quick: {
    groups: { key: string; label: string }[]
    actions: { group: string; key: string; label: string; text: string }[]
  }
  /** push 지킴이 */
  guard: {
    /** 여기에 올리면 실행 전에 묻는다(예: 자동 배포되는 main) */
    protectedBranches: string[]
    /** 보호 가지에 올릴 때 덧붙일 말(예: '운영에 자동 배포돼요.') */
    protectedNote: string
    /** 가지 이름 없는 push 도 묻는다 */
    askNoBranch: boolean
  }
  /** 작업 폴더가 이 정규식(대소문자 무시)에 맞으면 모드 전체를 끈다(무인 자동 작업 등) */
  offPaths: string[]
  /** 상태 줄에 함께 보일 하위 폴더 가지(예: 합치기 전용 폴더가 develop 인지) — null 이면 없음 */
  watch: null | { folder: string; branch: string; label: string }
}

declare module 'claude-code' {
  interface PluginState {
    'semo-desk': {
      config: Shaped<DeskConfig | null>
      board: Shaped<Board | null>
      tasks: Shaped<Tasks | null>
      selected: Shaped<Selected | null>
      detail: Shaped<TaskDetail | null>
      meters: Shaped<Meters | null>
      tally: Shaped<TokenTally | null>
      tokenView: Shaped<TokenView | null>
      /** 서랍 빠른 말에서 고른 갈래 key */
      bandTab: Shaped<string>
      /** 입력창 위 서랍을 펼쳤는지 */
      bandOpen: Shaped<boolean>
      /** 펼친 구역: 'p' 첫째 목록 · 'r' 둘째 목록 · 's' 현황판 · 'm' 리소스 · 't' 토큰 */
      drawerTab: Shaped<string>
      /** [모두 보기]를 누른 구역(구역 → true) */
      showAll: Shaped<Record<string, boolean>>
    }
  }
}
