#Requires -Version 5.1
<#
.SYNOPSIS
  회사 데스크톱 <-> 집 노트북 사이에서 Claude Code 설정과 프로젝트를 GitHub로 동기화합니다.

.DESCRIPTION
  sync            설정(~/.claude) + 등록된 프로젝트를 모두 받고/올립니다. (기본값)
  status          무엇이 바뀌었는지만 보여 줍니다. 아무것도 올리지 않습니다.
  add <경로> [주소] 프로젝트를 등록합니다.
                    - 이미 GitHub에 연결된 폴더:   add C:\work\game
                    - 아직 git이 아닌 폴더:        add "C:\work\ai부업" https://github.com/me/ai-side.git
                    - 이 PC에 없는 GitHub 프로젝트: add https://github.com/me/game.git
  list            등록된 프로젝트와 이 PC에서의 위치를 보여 줍니다.
  shortcut        바탕화면에 '더블클릭하면 sync' 아이콘을 만듭니다 (Windows).

  출근해서 한 번, 퇴근 전에 한 번 `sync` 하면 두 컴퓨터가 같아집니다.
#>
param(
  [Parameter(Position = 0)][string]$Command = 'sync',
  [Parameter(Position = 1)][string]$Arg1,
  [Parameter(Position = 2)][string]$Arg2
)

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

# ---------------------------------------------------------------- 경로/설정
$KitDir       = $PSScriptRoot
$ClaudeHome   = if ($env:CLAUDE_SYNC_HOME) { $env:CLAUDE_SYNC_HOME } else { Join-Path $HOME '.claude' }
$Mirror       = Join-Path $KitDir 'claude-home'
$ProjectsFile = Join-Path $KitDir 'projects.txt'
$Machine      = if ($env:CLAUDE_SYNC_MACHINE) { $env:CLAUDE_SYNC_MACHINE } else { [Environment]::MachineName }
$MachineFile  = Join-Path (Join-Path $KitDir 'machines') "$Machine.txt"
$AllowFile    = Join-Path $KitDir 'secret-scan-allow.txt'
$ProjectsRoot = if ($env:CLAUDE_SYNC_PROJECTS) { $env:CLAUDE_SYNC_PROJECTS } else { Join-Path $HOME 'Projects' }
$BackupRoot   = Join-Path $HOME '.claude-sync-backup'
$Utf8NoBom    = New-Object Text.UTF8Encoding $false

# ~/.claude 안에서 동기화할 것 (대화 기록, 로그인 정보, 캐시는 제외)
$SyncDirs  = @('skills', 'agents', 'commands', 'rules', 'output-styles', 'hooks')
$SyncFiles = @('CLAUDE.md', 'keybindings.json')
$SkipNames = @('node_modules', '.git', '__pycache__', '.venv', '.DS_Store', '.credentials.json')
# settings.json 에서 두 컴퓨터가 공유할 항목 (env/apiKey 같은 비밀은 공유하지 않음)
$SharedSettingKeys = @('enabledPlugins', 'extraKnownMarketplaces')

$SecretPatterns = @(
  'sk-ant-[A-Za-z0-9_\-]{20,}',
  'sk-(proj-)?[A-Za-z0-9]{32,}',
  'gh[pousr]_[A-Za-z0-9]{30,}',
  'github_pat_[A-Za-z0-9_]{30,}',
  'AKIA[0-9A-Z]{16}',
  'AIza[0-9A-Za-z_\-]{35}',
  'xox[baprs]-[A-Za-z0-9\-]{10,}',
  '-----BEGIN [A-Z ]*PRIVATE KEY-----'
)

$script:Problems = New-Object System.Collections.Generic.List[string]

function Say([string]$msg, [string]$color = 'Gray') { Write-Host $msg -ForegroundColor $color }
function Warn([string]$msg) { Write-Host "  ! $msg" -ForegroundColor Yellow; $script:Problems.Add($msg) }

# ---------------------------------------------------------------- git 도우미
# 사용: RunGit <폴더> <git 인자...>   (결과: .Code = 종료코드, .Out = 출력)
function RunGit {
  $dir = $args[0]
  $rest = @($args | Select-Object -Skip 1)
  $out = & git -C $dir @rest 2>&1 | ForEach-Object { "$_" }
  [pscustomobject]@{ Code = $LASTEXITCODE; Out = ($out -join "`n") }
}

function Test-GitRepo([string]$Dir) {
  (Test-Path (Join-Path $Dir '.git')) -and ((RunGit $Dir rev-parse --is-inside-work-tree).Code -eq 0)
}

function Assert-GitReady {
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Say 'git 이 설치되어 있지 않습니다. https://git-scm.com/download/win 에서 설치한 뒤 다시 실행하세요.' Red
    exit 1
  }
  if (-not (& git config --global user.name)) {
    $n = Read-Host '처음 한 번만: 커밋에 쓸 이름을 입력하세요 (예: 홍길동)'
    & git config --global user.name $n
  }
  if (-not (& git config --global user.email)) {
    $e = Read-Host '처음 한 번만: GitHub 계정 이메일을 입력하세요'
    & git config --global user.email $e
  }
  & git config --global core.quotepath false | Out-Null
}

# ---------------------------------------------------------------- 비밀키 검사
function Get-AllowList {
  if (Test-Path $AllowFile) {
    Get-Content $AllowFile -Encoding UTF8 | Where-Object { $_ -and -not $_.StartsWith('#') } | ForEach-Object { $_.Trim().Replace('\', '/') }
  }
}

# 스테이징된 파일 중 비밀키처럼 보이는 것을 찾습니다. 값은 출력하지 않습니다.
function Find-StagedSecrets([string]$Dir) {
  $allow = @(Get-AllowList)
  $hits = @()
  $files = (RunGit $Dir diff --cached --name-only --diff-filter=ACM).Out -split "`n" | Where-Object { $_ }
  foreach ($rel in $files) {
    if ($allow -contains $rel.Replace('\', '/')) { continue }
    $full = Join-Path $Dir $rel
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { continue }
    if ((Get-Item -LiteralPath $full -Force).Length -gt 1MB) { continue }
    $n = 0
    foreach ($line in [IO.File]::ReadAllLines($full)) {
      $n++
      foreach ($p in $SecretPatterns) {
        if ($line -match $p) { $hits += "$rel (줄 $n)"; break }
      }
    }
  }
  return $hits
}

# 변경 사항을 커밋합니다. 비밀키가 보이면 커밋하지 않고 $false 를 돌려줍니다.
function Save-Changes([string]$Dir, [string]$Label) {
  RunGit $Dir add -A | Out-Null
  if ((RunGit $Dir diff --cached --quiet).Code -eq 0) { return $true }
  $hits = @(Find-StagedSecrets $Dir)
  if ($hits.Count -gt 0) {
    RunGit $Dir reset -q | Out-Null
    Warn "$Label : 비밀키(API 키/토큰)로 보이는 내용이 있어 올리지 않았습니다."
    foreach ($h in $hits) { Say "      - $h" Yellow }
    Say '      키를 지우거나 .gitignore 에 넣으세요. 가짜 예시라면 secret-scan-allow.txt 에 파일 경로를 적으면 됩니다.' Yellow
    return $false
  }
  $msg = "sync: $Machine $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
  $r = RunGit $Dir commit -q -m $msg
  if ($r.Code -ne 0) { Warn "$Label : 커밋 실패`n$($r.Out)"; return $false }
  Say "  - [$Label] 변경 사항 저장 ($msg)"
  return $true
}

# 받기(pull) 후 올리기(push). 충돌이 나면 되돌리고 알려 줍니다.
function Sync-Remote([string]$Dir, [string]$Label) {
  if ((RunGit $Dir remote get-url origin).Code -ne 0) {
    Warn "$Label : GitHub 주소(origin)가 연결되어 있지 않습니다."
    return $false
  }
  $branch = (RunGit $Dir rev-parse --abbrev-ref HEAD).Out.Trim()
  $fetch = RunGit $Dir fetch -q origin
  if ($fetch.Code -ne 0) { Warn "$Label : GitHub 에 연결할 수 없습니다 (인터넷/로그인 확인).`n$($fetch.Out)"; return $false }

  $hasRemoteBranch = (RunGit $Dir rev-parse --verify --quiet "origin/$branch").Code -eq 0
  if ($hasRemoteBranch) {
    $merge = RunGit $Dir merge --no-edit -q "origin/$branch"
    if ($merge.Code -ne 0) {
      RunGit $Dir merge --abort | Out-Null
      Warn "$Label : 두 컴퓨터에서 같은 부분을 고쳐서 자동으로 합칠 수 없습니다. 이 프로젝트는 건너뜁니다."
      Say "      이 PC 의 변경은 저장해 두었습니다. Claude Code 에서 이 폴더를 열고`n      'origin/$branch 를 merge 하고 충돌을 해결한 뒤 push 해 줘' 라고 요청하세요." Yellow
      return $false
    }
  }
  $ahead = if ($hasRemoteBranch) { [int](RunGit $Dir rev-list --count "origin/$branch..HEAD").Out.Trim() } else { 1 }
  if ($ahead -gt 0) {
    $push = RunGit $Dir push -q -u origin $branch
    if ($push.Code -ne 0) { Warn "$Label : 올리기(push) 실패`n$($push.Out)"; return $false }
    Say "  - [$Label] GitHub 에 올림 ($ahead 개 커밋)"
  }
  return $true
}

# ---------------------------------------------------------------- 파일 복사 (최신 것이 이김, 삭제는 전파하지 않음)
function Test-SkipPath([string]$rel) {
  foreach ($part in ($rel -split '[\\/]')) {
    if ($SkipNames -contains $part -or $part -like '.env*') { return $true }
  }
  return $false
}

function Get-FileHashSafe([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash }

# $Src 의 파일 중 $Dst 보다 새로운 것만 복사합니다. $BackupDir 가 있으면 덮어쓰기 전 원본을 보관합니다.
function Copy-Newer([string]$Src, [string]$Dst, [string]$BackupDir) {
  $copied = 0
  if (-not (Test-Path -LiteralPath $Src)) { return 0 }
  $srcItem = Get-Item -LiteralPath $Src -Force
  if ($srcItem.PSIsContainer) {
    $pairs = Get-ChildItem -LiteralPath $Src -Recurse -File -Force | ForEach-Object {
      $rel = $_.FullName.Substring($srcItem.FullName.Length).TrimStart('\', '/')
      if (-not (Test-SkipPath $rel)) { [pscustomobject]@{ From = $_; Rel = $rel } }
    }
  } else {
    $pairs = @([pscustomobject]@{ From = $srcItem; Rel = '' })
  }
  foreach ($pair in $pairs) {
    $target = if ($pair.Rel) { Join-Path $Dst $pair.Rel } else { $Dst }
    $exists = Test-Path -LiteralPath $target -PathType Leaf
    if ($exists) {
      $t = Get-Item -LiteralPath $target -Force
      if ($pair.From.LastWriteTimeUtc -le $t.LastWriteTimeUtc.AddSeconds(2)) { continue }
      if ($pair.From.Length -eq $t.Length -and (Get-FileHashSafe $pair.From.FullName) -eq (Get-FileHashSafe $target)) {
        $t.LastWriteTimeUtc = $pair.From.LastWriteTimeUtc
        continue
      }
      if ($BackupDir) {
        $relForBackup = $target.Substring($ClaudeHome.Length).TrimStart('\', '/')
        $b = Join-Path $BackupDir $relForBackup
        New-Item -ItemType Directory -Force -Path (Split-Path $b) | Out-Null
        [IO.File]::Copy($target, $b, $true)
      }
    }
    New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
    [IO.File]::Copy($pair.From.FullName, $target, $true)
    [IO.File]::SetLastWriteTimeUtc($target, $pair.From.LastWriteTimeUtc)
    $copied++
  }
  return $copied
}

# ---------------------------------------------------------------- settings.json (플러그인 목록만 공유)
function Read-Json([string]$p) {
  if (-not (Test-Path -LiteralPath $p)) { return $null }
  $raw = [IO.File]::ReadAllText($p)
  if (-not $raw.Trim()) { return $null }
  try { return ($raw | ConvertFrom-Json) } catch { Warn "$p 를 읽을 수 없습니다 (JSON 형식 오류). 설정 공유를 건너뜁니다."; return $false }
}

function Write-Json([string]$p, $obj) {
  [IO.File]::WriteAllText($p, (ConvertTo-Json -InputObject $obj -Depth 30), $Utf8NoBom)
}

# $Base 의 공유 항목에 $Over 의 값을 덮어써서 합칩니다. 바뀌었으면 $true.
function Merge-SharedSettings($Base, $Over) {
  $changed = $false
  foreach ($key in $SharedSettingKeys) {
    $o = $Over.$key
    if ($null -eq $o) { continue }
    if ($null -eq $Base.$key) {
      $Base | Add-Member -NotePropertyName $key -NotePropertyValue ([pscustomobject]@{}) -Force
    }
    foreach ($prop in $o.PSObject.Properties) {
      $cur = $Base.$key.($prop.Name)
      if ((ConvertTo-Json -InputObject $cur -Depth 30 -Compress) -ne (ConvertTo-Json -InputObject $prop.Value -Depth 30 -Compress)) {
        $Base.$key | Add-Member -NotePropertyName $prop.Name -NotePropertyValue $prop.Value -Force
        $changed = $true
      }
    }
  }
  return $changed
}

function Export-Settings {
  $local = Read-Json (Join-Path $ClaudeHome 'settings.json')
  if (-not $local) { return }
  $sharedPath = Join-Path $Mirror 'settings.shared.json'
  $shared = Read-Json $sharedPath
  if ($shared -eq $false) { return }
  if ($null -eq $shared) { $shared = [pscustomobject]@{} }
  if (Merge-SharedSettings $shared $local) { Write-Json $sharedPath $shared }
}

function Import-Settings([string]$BackupDir) {
  $shared = Read-Json (Join-Path $Mirror 'settings.shared.json')
  if (-not $shared) { return }
  $localPath = Join-Path $ClaudeHome 'settings.json'
  $local = Read-Json $localPath
  if ($local -eq $false) { return }
  if ($null -eq $local) { $local = [pscustomobject]@{} }
  if (Merge-SharedSettings $local $shared) {
    if (Test-Path $localPath) {
      New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
      Copy-Item -LiteralPath $localPath (Join-Path $BackupDir 'settings.json') -Force
    }
    Write-Json $localPath $local
    Say '  - 플러그인 설정을 합쳤습니다 (settings.json)'
  }
}

# ---------------------------------------------------------------- 1) Claude Code 설정 동기화
function Sync-ClaudeHome {
  Say "`n[1/2] Claude Code 설정 (~/.claude) 동기화" Cyan
  New-Item -ItemType Directory -Force -Path $Mirror, $ClaudeHome | Out-Null

  $out = 0
  foreach ($d in $SyncDirs)  { $out += Copy-Newer (Join-Path $ClaudeHome $d) (Join-Path $Mirror $d) $null }
  foreach ($f in $SyncFiles) { $out += Copy-Newer (Join-Path $ClaudeHome $f) (Join-Path $Mirror $f) $null }
  Export-Settings
  if ($out) { Say "  - 이 PC 에서 바뀐 파일 $out 개를 담았습니다" }

  if (-not (Save-Changes $KitDir '설정 저장소')) {
    Say '  설정 동기화를 멈췄습니다. 위 안내를 처리한 뒤 다시 실행하세요.' Red
    return $false
  }
  if (-not (Sync-Remote $KitDir '설정 저장소')) { return $false }

  $backup = Join-Path $BackupRoot (Get-Date -Format 'yyyyMMdd-HHmmss')
  $in = 0
  foreach ($d in $SyncDirs)  { $in += Copy-Newer (Join-Path $Mirror $d) (Join-Path $ClaudeHome $d) $backup }
  foreach ($f in $SyncFiles) { $in += Copy-Newer (Join-Path $Mirror $f) (Join-Path $ClaudeHome $f) $backup }
  Import-Settings $backup
  if ($in) { Say "  - 다른 컴퓨터에서 온 파일 $in 개를 적용했습니다" Green }
  if (Test-Path $backup) { Say "  - 덮어쓴 파일의 원래 내용은 여기 보관: $backup" }

  # 오래된 백업은 최근 10개만 남깁니다
  if (Test-Path $BackupRoot) {
    Get-ChildItem $BackupRoot -Directory | Sort-Object Name -Descending | Select-Object -Skip 10 |
      ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force }
  }
  Say '  완료' Green
  return $true
}

# ---------------------------------------------------------------- 프로젝트 목록
function Read-Table([string]$p) {
  $t = [ordered]@{}
  if (Test-Path $p) {
    foreach ($line in Get-Content $p -Encoding UTF8) {
      if (-not $line.Trim() -or $line.TrimStart().StartsWith('#')) { continue }
      $parts = $line.Split('|', 2)
      if ($parts.Count -eq 2) { $t[$parts[0].Trim()] = $parts[1].Trim() }
    }
  }
  return $t
}

function Write-Table([string]$p, $t, [string]$header) {
  New-Item -ItemType Directory -Force -Path (Split-Path $p) | Out-Null
  $lines = @($header) + @($t.Keys | Sort-Object | ForEach-Object { "$_ | $($t[$_])" })
  [IO.File]::WriteAllText($p, (($lines -join "`n") + "`n"), $Utf8NoBom)
}

function Get-NameFromUrl([string]$url) { ($url.TrimEnd('/') -split '/')[-1] -replace '\.git$', '' }

function Write-DefaultGitignore([string]$Dir) {
  $gi = Join-Path $Dir '.gitignore'
  if (Test-Path $gi) { return }
  $text = @('node_modules/', '.venv/', '__pycache__/', 'dist/', 'build/', '.env', '.env.*', '*.pem', '*.key',
            '.DS_Store', 'Thumbs.db', '.claude/settings.local.json') -join "`n"
  [IO.File]::WriteAllText($gi, $text + "`n", $Utf8NoBom)
}

# ---------------------------------------------------------------- 2) 프로젝트 동기화
function Sync-Projects {
  Say "`n[2/2] 프로젝트 동기화" Cyan
  $projects = Read-Table $ProjectsFile
  $mine = Read-Table $MachineFile
  if ($projects.Count -eq 0) { Say '  등록된 프로젝트가 없습니다. `sync add <폴더>` 로 등록하세요.'; return }

  $mapChanged = $false
  foreach ($name in $projects.Keys) {
    $url = $projects[$name]
    Say "`n  ▶ $name" White
    $path = $mine[$name]
    if (-not $path) {
      $path = Join-Path $ProjectsRoot $name
      $mine[$name] = $path
      $mapChanged = $true
    }
    if (-not (Test-Path $path)) {
      Say "  - 이 PC 에 없어서 내려받습니다 → $path" Green
      New-Item -ItemType Directory -Force -Path (Split-Path $path) | Out-Null
      & git clone -q $url $path
      if ($LASTEXITCODE -ne 0) { Warn "$name : 내려받기 실패 ($url)" }
      continue
    }
    if (-not (Test-GitRepo $path)) { Warn "$name : $path 가 git 폴더가 아닙니다. 건너뜁니다."; continue }
    if (Save-Changes $path $name) { [void](Sync-Remote $path $name) }
  }
  if ($mapChanged) { Write-Table $MachineFile $mine "# $Machine 에서 각 프로젝트의 위치 (이름 | 경로)" }
}

# ---------------------------------------------------------------- add / list / status
function Add-Project([string]$A, [string]$B) {
  if (-not $A) { Say '사용법: sync add <폴더경로> [GitHub주소]   또는   sync add <GitHub주소>' Yellow; exit 1 }
  $projects = Read-Table $ProjectsFile
  $mine = Read-Table $MachineFile

  if ($A -match '^(https?|ssh|git|file)[:@]') {         # add <주소>  → 이 PC 로 내려받기
    $url = $A; $name = Get-NameFromUrl $url
    $path = if ($B) { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($B) } else { Join-Path $ProjectsRoot $name }
    if (-not (Test-Path $path)) { & git clone $url $path; if ($LASTEXITCODE -ne 0) { exit 1 } }
  } else {
    $path = (Resolve-Path -LiteralPath $A -ErrorAction SilentlyContinue).Path
    if (-not $path) { Say "폴더를 찾을 수 없습니다: $A" Red; exit 1 }
    if (Test-GitRepo $path) {
      $url = (RunGit $path remote get-url origin).Out.Trim()
      if ((RunGit $path remote get-url origin).Code -ne 0) {
        if (-not $B) { Say '이 폴더는 GitHub 주소가 연결되어 있지 않습니다. 주소를 함께 적어 주세요.' Yellow; exit 1 }
        $url = $B; RunGit $path remote add origin $url | Out-Null
      }
    } else {
      if (-not $B) {
        Say '이 폴더는 아직 GitHub 에 없습니다.' Yellow
        Say '  1) https://github.com/new 에서 Private 저장소를 빈 상태로 만들고' Yellow
        Say "  2) sync add `"$A`" https://github.com/<아이디>/<저장소>.git  으로 다시 실행하세요." Yellow
        exit 1
      }
      $url = $B
      Write-DefaultGitignore $path
      RunGit $path init -q | Out-Null
      RunGit $path checkout -q -b main | Out-Null
      RunGit $path remote add origin $url | Out-Null
    }
    $name = Get-NameFromUrl $url
    if (Save-Changes $path $name) { [void](Sync-Remote $path $name) }
  }
  $projects[$name] = $url
  $mine[$name] = $path
  Write-Table $ProjectsFile $projects '# 동기화할 프로젝트 (이름 | GitHub 주소)'
  Write-Table $MachineFile $mine "# $Machine 에서 각 프로젝트의 위치 (이름 | 경로)"
  Say "등록 완료: $name → $path" Green
  if (Save-Changes $KitDir '설정 저장소') { [void](Sync-Remote $KitDir '설정 저장소') }
}

function Show-List {
  $projects = Read-Table $ProjectsFile
  $mine = Read-Table $MachineFile
  Say "등록된 프로젝트 ($Machine 기준)" Cyan
  foreach ($n in $projects.Keys) {
    $p = $mine[$n]
    $state = if ($p -and (Test-Path $p)) { $p } else { '(이 PC 에 없음 - sync 하면 내려받음)' }
    Say ("  {0,-24} {1}" -f $n, $state)
  }
}

function Show-Status {
  Say "`n설정 저장소 (~/.claude 사본)" Cyan
  RunGit $KitDir fetch -q origin | Out-Null
  Say (RunGit $KitDir status -sb --short).Out
  $projects = Read-Table $ProjectsFile
  $mine = Read-Table $MachineFile
  foreach ($n in $projects.Keys) {
    $p = $mine[$n]
    Say "`n$n" Cyan
    if (-not $p -or -not (Test-Path $p)) { Say '  이 PC 에 없음 (sync 하면 내려받음)'; continue }
    RunGit $p fetch -q origin | Out-Null
    Say (RunGit $p status -sb --short).Out
  }
}

function New-DesktopShortcut {
  if ($env:OS -ne 'Windows_NT') { Say '바탕화면 바로가기는 Windows 에서만 만들 수 있습니다.' Yellow; return }
  $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Claude 동기화.lnk'
  $sc = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
  $sc.TargetPath = Join-Path $KitDir 'sync.cmd'
  $sc.WorkingDirectory = $KitDir
  $sc.Save()
  Say "바탕화면에 'Claude 동기화' 아이콘을 만들었습니다. 더블클릭하면 sync 됩니다." Green
}

# ---------------------------------------------------------------- 실행
Assert-GitReady
if (-not (Test-GitRepo $KitDir)) {
  Say "이 폴더($KitDir)는 git 저장소가 아닙니다. README 의 '처음 설정' 순서대로 git clone 한 폴더에서 실행하세요." Red
  exit 1
}

switch ($Command.ToLower()) {
  'sync'   { if (Sync-ClaudeHome) { Sync-Projects; [void](Save-Changes $KitDir '설정 저장소'); [void](Sync-Remote $KitDir '설정 저장소') } }
  'status' { Show-Status; exit 0 }
  'add'    { Add-Project $Arg1 $Arg2 }
  'list'   { Show-List; exit 0 }
  'shortcut' { New-DesktopShortcut; exit 0 }
  default  { Get-Help $PSCommandPath -Detailed; exit 0 }
}

Say ''
if ($script:Problems.Count -gt 0) {
  Say "끝났지만 확인할 것이 $($script:Problems.Count) 개 있습니다 (위의 노란 ! 표시)." Yellow
  exit 1
}
Say "모두 동기화되었습니다. ($Machine)" Green
