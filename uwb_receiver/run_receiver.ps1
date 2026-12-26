[CmdletBinding()]
param(
    [switch]$InstallDependencies,
    [int]$Port = 0,
    [string]$BoatHost = "",
    [switch]$NoSend
)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$python = Join-Path $root ".venv\Scripts\python.exe"
if ($InstallDependencies) {
    if (-not (Test-Path -LiteralPath $python)) {
        & python -m venv (Join-Path $root ".venv")
        if ($LASTEXITCODE -ne 0) { throw "Could not create Python environment." }
    }
    & $python -m pip install -r (Join-Path $root "requirements.txt")
    if ($LASTEXITCODE -ne 0) { throw "Dependency installation failed." }
}
if (-not (Test-Path -LiteralPath $python)) {
    $python = (Get-Command python -ErrorAction Stop).Source
}
& $python -c "import numpy"
if ($LASTEXITCODE -ne 0) { throw "Run with -InstallDependencies first." }
$receiverArgs = @((Join-Path $root "receive_coordinates.py"))
if ($Port -ne 0) { $receiverArgs += @("--port", "$Port") }
if ($BoatHost -ne "") { $receiverArgs += @("--boat-host", $BoatHost) }
if ($NoSend) { $receiverArgs += @("--no-send") }
& $python @receiverArgs
exit $LASTEXITCODE
