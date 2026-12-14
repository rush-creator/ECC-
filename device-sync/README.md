# Claude 동기화 키트 (회사 데스크톱 ↔ 집 노트북)

GitHub를 가운데 두고 두 컴퓨터를 똑같이 맞춰 줍니다.
**일을 시작할 때 한 번, 끝낼 때 한 번** 바탕화면의 `Claude 동기화` 아이콘을 더블클릭하면 됩니다.

```text
 회사 데스크톱 ──sync──▶  GitHub (비공개)  ◀──sync── 집 노트북
```

## 무엇이 옮겨지나

| 옮겨짐 | 옮겨지지 않음 (안전을 위해) |
|--------|-----------------------------|
| `~/.claude/CLAUDE.md` (나만의 규칙) | 대화 기록 (`~/.claude/projects`) |
| `skills`, `agents`, `commands`, `rules`, `output-styles`, `hooks` 폴더 | 로그인 정보 (`.credentials.json`) |
| `keybindings.json` | `settings.json` 의 `env`, API 키 |
| `settings.json` 의 플러그인 목록 | `.env` 파일, `node_modules` |
| 등록한 프로젝트 폴더 전체 | |

- 같은 파일을 양쪽에서 고쳤다면 **나중에 고친 쪽**이 남습니다.
  덮어쓰기 전 원래 내용은 `~/.claude-sync-backup/날짜/` 에 보관됩니다 (최근 10번).
- 파일을 **지운 것은 다른 컴퓨터로 전파되지 않습니다** (실수로 지워도 안전).
- API 키·토큰처럼 보이는 내용이 있으면 올리지 않고 멈춥니다.
- claude.ai 대화, 프로젝트, 조직 플러그인 스킬은 계정에 붙어 있어서 원래 두 컴퓨터에서 같습니다.

## 처음 설정 — 회사 데스크톱 (한 번만)

PowerShell 을 열고 한 줄씩 실행합니다.

1. 키트 내려받기

   ```powershell
   git clone https://github.com/rush-creator/claude-sync "$HOME\claude-sync"
   ```

2. 바탕화면 아이콘 만들기

   ```powershell
   & "$HOME\claude-sync\sync.cmd" shortcut
   ```

3. 프로젝트 등록 — 폴더마다 한 번씩

   이미 GitHub 에 있는 폴더 (예: math-adventure):

   ```powershell
   & "$HOME\claude-sync\sync.cmd" add "C:\경로\math-adventure"
   ```

   아직 GitHub 에 없는 폴더 (예: ai부업, claude-work)는
   먼저 <https://github.com/new> 에서 **Private** 저장소를 비어 있는 상태로 만든 뒤
   (이름은 영어로, 예: `ai-side-job`) 그 주소를 함께 적습니다.

   ```powershell
   & "$HOME\claude-sync\sync.cmd" add "C:\경로\ai부업" https://github.com/rush-creator/ai-side-job.git
   ```

4. 첫 동기화 — 바탕화면 `Claude 동기화` 더블클릭

처음 올릴 때 GitHub 로그인 창이 뜨면 로그인하면 됩니다 (한 번만).

## 처음 설정 — 집 노트북 (한 번만)

```powershell
git clone https://github.com/rush-creator/claude-sync "$HOME\claude-sync"
```

```powershell
& "$HOME\claude-sync\sync.cmd" shortcut
```

그리고 바탕화면 `Claude 동기화` 를 더블클릭하면:

- 데스크톱의 CLAUDE.md, 스킬, 에이전트, 명령어가 노트북에 들어오고
- 노트북에만 있던 것은 데스크톱 쪽으로 올라가며
- 노트북에 없는 프로젝트는 `C:\Users\<나>\Projects\` 아래에 자동으로 내려받아집니다.

## 매일 쓰는 법

1. 출근 / 귀가 후 작업 시작 → `Claude 동기화` 더블클릭
2. 평소처럼 Claude Code 로 작업
3. 자리를 뜨기 전 → `Claude 동기화` 더블클릭

명령으로 쓰고 싶다면 (`$HOME\claude-sync` 폴더에서):

| 명령 | 하는 일 |
|------|---------|
| `.\sync.cmd` | 전부 받고 올리기 |
| `.\sync.cmd status` | 무엇이 바뀌었는지 보기만 |
| `.\sync.cmd list` | 등록된 프로젝트와 이 PC 에서의 위치 |
| `.\sync.cmd add <폴더> [주소]` | 프로젝트 등록 |
| `.\sync.cmd add <GitHub주소>` | 이 PC 에 없는 GitHub 프로젝트를 받아서 등록 |

## 문제가 생기면

- **"두 컴퓨터에서 같은 부분을 고쳐서…"**
  양쪽에서 같은 파일의 같은 곳을 고친 경우입니다. 이 PC 의 작업은 저장되어 있으니,
  Claude Code 에서 그 폴더를 열고 안내된 문장 그대로 요청하면 정리해 줍니다.
- **"비밀키로 보이는 내용이…"**
  표시된 파일에서 키를 지우거나 `.gitignore` 에 넣으세요.
  문서 속 가짜 예시라면 `secret-scan-allow.txt` 에 그 파일 경로를 한 줄로 적으면 됩니다.
- **노트북 내용이 덮어써졌다**
  `~/.claude-sync-backup/` 의 가장 최근 폴더에 원래 파일이 있습니다.
- **Mac 노트북**
  `brew install powershell` 후 `pwsh ~/claude-sync/sync.ps1` 로 똑같이 쓸 수 있습니다.

## 설치 없이 쓰는 다른 방법

claude.ai/code 의 클라우드 세션은 GitHub 저장소에서 바로 작업하므로
어느 컴퓨터에서 열어도 같은 상태입니다. 프로젝트가 GitHub 에 올라가 있으면
노트북에 아무것도 설치하지 않고 이어서 작업할 수 있습니다.
