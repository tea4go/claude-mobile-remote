param(
  [string]$Repo = $(if ($env:REMOTE_CLI_REPO) { $env:REMOTE_CLI_REPO } else { "tea4go/claude-mobile-remote" }),
  [string]$Version = $(if ($env:REMOTE_CLI_VERSION) { $env:REMOTE_CLI_VERSION } else { "latest" }),
  [string]$InstallDir = $(if ($env:REMOTE_CLI_INSTALL_DIR) { $env:REMOTE_CLI_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA "Programs\remote-cli" })
)

$ErrorActionPreference = "Stop"
$Asset = "remote-cli_windows_amd64.zip"
if ($Version -eq "latest") {
  $Url = "https://github.com/$Repo/releases/latest/download/$Asset"
} else {
  $Url = "https://github.com/$Repo/releases/download/$Version/$Asset"
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("remote-cli-" + [System.Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null

try {
  $ArchivePath = Join-Path $TempDir $Asset
  Write-Host "Downloading $Url..."
  Invoke-WebRequest -Uri $Url -OutFile $ArchivePath
  Expand-Archive -Path $ArchivePath -DestinationPath $TempDir -Force
  Copy-Item -Path (Join-Path $TempDir "remote-cli.exe") -Destination (Join-Path $InstallDir "remote-cli.exe") -Force
} finally {
  Remove-Item -Recurse -Force $TempDir -ErrorAction SilentlyContinue
}

$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not ($UserPath -split ";" | Where-Object { $_ -eq $InstallDir })) {
  [Environment]::SetEnvironmentVariable("Path", "$UserPath;$InstallDir", "User")
  Write-Host "Added $InstallDir to User PATH (restart your terminal to take effect)."
}

Write-Host "Installed remote-cli.exe to $InstallDir"
Write-Host ""
Write-Host "Next steps:"
Write-Host "  remote-cli doctor"
Write-Host "  remote-cli start          # background daemon (no auto-start on boot)"
Write-Host "  remote-cli pair           # show QR code"
Write-Host "  # Or run foreground only: remote-cli serve"
Write-Host "  # Optional auto-start on boot: remote-cli service install"
