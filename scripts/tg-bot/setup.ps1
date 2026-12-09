# 텔레그램 작업 봇 처음 준비 (한 번만): 봇 전용 작업 폴더(../trend-dash-bot, git worktree) 만들고 패키지 설치
$repo = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$bot = Join-Path (Split-Path $repo -Parent) "trend-dash-bot"
if (-not (Test-Path (Join-Path $bot ".git"))) {
  git -C $repo fetch origin
  git -C $repo worktree add --detach $bot origin/main
}
Push-Location $bot
npm ci --no-audit --no-fund
Pop-Location
"봇 작업 폴더 준비 완료: $bot"
