# semo-desk — 입력창 위 작업대 서랍

Claude Code 입력창 바로 위에 한 줄짜리 서랍을 붙이는 모드예요. 접어 두면 일감 숫자와 플랜 사용량만 보이고, 펼치면 일감 목록과 상세, 자주 쓰는 말 단추가 나와요. 단추는 모두 **입력창에 글만 채워요** — 보내기는 직접 해요.

## 할 수 있는 것

- **일감 칸** — Jira(Atlassian 연결) 또는 GitHub 이슈(`gh`)에서 목록 1~2개(예: 진행 중·검토 중)를 읽어 숫자로 보여 주고, 펼치면 목록 → 상세 → "지금 상태 / 이어서 진행 / 막힌 곳" 단추로 바로 물어볼 수 있어요.
- **빠른 말** — 처음엔 비어 있어요. **[내 대화로 빠른 말 만들기]** 를 누르면 Claude 가 내 지난 대화(`~/.claude/projects`)에서 자주 한 말을 찾아 단추로 제안하고, 내가 고른 것만 저장해요.
- **리소스** — 플랜 사용량(5시간·주간)과 CPU·메모리·디스크(윈도우).
- **토큰** — 대화창이 얼마나 찼는지와 항목별 크기, 이 세션의 모델별 토큰(입력·출력·캐시 읽기·쓰기·요청 수, 하위 에이전트 몫 따로), 예상 비용(추정치)·캐시 남은 시간. 모델별 토큰은 작업대가 켜진 뒤 응답부터 세요.
- **현황판 칸(선택)** — 작업 폴더 위쪽의 마크다운 표 파일(예: `BOARD.md`)을 줄마다 보여 줘요.
- **push 지킴이** — 보호 가지(기본 `main`·`master`)에 올리거나 `--force` 로 덮어 올리면 실행 전에 한 번 더 물어요.
- **상태 줄** — 지금 폴더와 git 가지.

## 설치

터미널의 Claude Code 에서:

```
/plugin install semo-desk --marketplace gongpal222/semo-desk
```

셸에서:

```
claude plugin install semo-desk --marketplace gongpal222/semo-desk
```

데스크톱 앱: 입력창 옆 **+** → Plugins → Add marketplace 에 `gongpal222/semo-desk` → Add plugin.

## 처음 설정

설정은 사람마다 달라서 모드 저장소에 따로 두고, **Claude 에게 말로 고쳐요**. 모드가 설정 도구(`desk_config_get`·`desk_config_set`)를 Claude 에게 줘요.

- 서랍의 **[내 대화로 빠른 말 만들기]** → 내 대화에서 단추를 만들어요.
- 서랍의 **[설정]** 이나 "작업대 설정 보여줘" → 지금 설정을 보고 바꿔요. 일감 칸이 비어 있으면 Jira 와 GitHub 중 무엇으로 연결할지, 목록 검색식(JQL 또는 이슈 검색어)도 같이 정해요.

말로 이렇게 해도 돼요: "작업대 일감을 GitHub 이슈 `is:open assignee:@me` 로 바꿔줘", "빠른 말에 '커밋' 단추 넣어줘", "release 가지도 push 전에 물어보게 해줘".

| 설정 | 뜻 |
|---|---|
| `tasks` | 일감 공급원(`jira`·`github`)과 목록 1~2개(`label`·`query`·`sortByDue`) |
| `board` | 현황판 표 파일 이름과 단추 이름 |
| `quick` | 빠른 말 갈래(탭)와 단추(`label`·`text`) |
| `guard` | 보호 가지 목록, 덧붙일 말, 가지 이름 없는 push 도 물을지 |
| `offPaths` | 이 정규식에 맞는 폴더에서는 모드를 끔(사람 없는 자동 작업 등) |
| `watch` | 상태 줄에 함께 보일 하위 폴더 가지 |

## 필요한 것

- Jira: Claude 에 Atlassian 연결(Jira 검색 도구 `searchJiraIssuesUsingJql`)
- GitHub 이슈: [GitHub CLI](https://cli.github.com/) `gh` 로그인
- CPU·메모리·디스크: 윈도우(PowerShell). 맥·리눅스에서는 플랜 사용량만 보여요.

## 고마운 곳

컴퓨터 자원을 읽는 `scripts/stats-windows.ps1` 은 [claude-disk-band](https://github.com/aisyncclub/claude-disk-band)의 스크립트를 그대로 가져왔어요(MIT, 저작권 표시 `scripts/LICENSE-disk-band.txt`).

## 라이선스

MIT — `LICENSE` 파일.
