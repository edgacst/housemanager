$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$project = Split-Path -Parent $PSScriptRoot
$runtime = (New-Item -ItemType Directory -Force -Path (Join-Path $project '.housemanager-local/runtime')).FullName
$goExe = Join-Path $runtime 'go/bin/go.exe'
$restExe = Join-Path $runtime 'postgrest/postgrest.exe'
$authExe = Join-Path $runtime 'gotrue.exe'
$authSource = Join-Path $runtime 'supabase-auth'

function Get-ReleaseArchive($Url, $Filename, $Sha256, $Destination) {
  $archive = Join-Path $runtime $Filename
  if (-not (Test-Path -LiteralPath $archive)) {
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $archive -TimeoutSec 180
  }
  if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $Sha256) {
    throw "Checksum mismatch: $archive"
  }
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  tar.exe -xf $archive -C $Destination
  if ($LASTEXITCODE) { throw "Could not extract: $archive" }
}

if (-not (Test-Path -LiteralPath $restExe)) {
  Get-ReleaseArchive 'https://github.com/PostgREST/postgrest/releases/download/v16.6/postgrest-v16.6-windows-x86-64.zip' 'postgrest-v16.6-windows-x86-64.zip' '77c9e51d7c177a8e1a1e7399f1c43ebecd4c0a895c231b58a3e524a87df115ea' (Join-Path $runtime 'postgrest')
}

if (-not (Test-Path -LiteralPath $authSource)) {
  git clone --depth 1 --branch v2.199.0 https://github.com/supabase/auth.git $authSource
  if ($LASTEXITCODE) { throw 'Could not retrieve the official Supabase Auth source.' }
}
if ((git -C $authSource rev-parse HEAD) -ne '0725a1d90cd9fbbb2a26f3baf18afd400a436f66') {
  throw 'Unexpected Supabase Auth source version.'
}

if (-not (Test-Path -LiteralPath $authExe)) {
  $windowsPatch = Join-Path $PSScriptRoot 'supabase-auth-windows.patch'
  if (Select-String -LiteralPath (Join-Path $authSource 'cmd/serve_cmd.go') -SimpleMatch 'unix.SO_REUSEPORT' -Quiet) {
    git -C $authSource apply $windowsPatch
    if ($LASTEXITCODE) { throw 'Could not apply the Windows listener patch.' }
  }
  if (-not (Test-Path -LiteralPath $goExe)) {
    Get-ReleaseArchive 'https://go.dev/dl/go1.27.4.windows-amd64.zip' 'go1.27.4.windows-amd64.zip' '178ab98950ac69ab25069307dc6ade79f3816e414cce95b4da166a115cde1e7e' $runtime
  }
  $env:GOCACHE = Join-Path $runtime 'go-cache'
  $env:GOMODCACHE = Join-Path $runtime 'go-modules'
  $env:CGO_ENABLED = '0'
  Push-Location -LiteralPath $authSource
  try {
    & $goExe build -trimpath -o $authExe .
    if ($LASTEXITCODE) { throw 'Could not build Supabase Auth.' }
  } finally {
    Pop-Location
  }
}

Write-Output 'Local runtime setup complete. Run npm run dev.'
