[CmdletBinding()]
param(
    [switch]$LocalOnly,
    [switch]$Stop,
    [switch]$Https
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'
$py = Join-Path $backend '.venv\Scripts\python.exe'
$hostArg = if ($LocalOnly) { '127.0.0.1' } else { '0.0.0.0' }
$scheme = if ($Https) { 'https' } else { 'http' }

if ($Https) {
    foreach ($f in @('dev-cert.pem', 'dev-key.pem')) {
        if (-not (Test-Path -LiteralPath (Join-Path $root "certs\$f"))) {
            throw "Missing certs\$f. Run: mkcert -cert-file certs\dev-cert.pem -key-file certs\dev-key.pem localhost 127.0.0.1 ::1 <your-LAN-IP>"
        }
    }
}
$env:CUBECAM_HTTPS = if ($Https) { '1' } else { $null }

function Get-ProjectListeners {
    $found = @()
    foreach ($port in @(8000, 5173)) {
        $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
        foreach ($c in $conns) {
            $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)" -ErrorAction SilentlyContinue
            if ($p -and ($p.CommandLine -match 'cubecam\.api\.main:app' -or $p.CommandLine -match 'vite(\.js|\s)')) {
                $found += [pscustomobject]@{ Port = $port; Id = $p.ProcessId; CommandLine = $p.CommandLine }
            }
        }
    }
    return $found
}

if ($Stop) {
    $list = @(Get-ProjectListeners)
    if ($list.Count -eq 0) {
        Write-Host 'No Cube Cam server is running.'
        return
    }
    foreach ($e in $list) {
        try {
            Stop-Process -Id $e.Id -Force -ErrorAction Stop
            Write-Host "Stopped PID $($e.Id) on port $($e.Port)"
        } catch {
            Write-Warning "Could not stop PID $($e.Id): $($_.Exception.Message)"
        }
    }
    return
}

if (-not (Test-Path -LiteralPath $py)) {
    throw "Backend venv not found: $py"
}
if (-not (Test-Path -LiteralPath (Join-Path $frontend 'node_modules'))) {
    throw "Frontend dependencies not found. Run 'npm install' in $frontend first."
}

foreach ($e in @(Get-ProjectListeners)) {
    Write-Host "Stopping previous Cube Cam process on port $($e.Port) (PID $($e.Id))"
    Stop-Process -Id $e.Id -Force -ErrorAction SilentlyContinue
}

foreach ($port in @(8000, 5173)) {
    $blocker = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($blocker) {
        $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($blocker.OwningProcess)" -ErrorAction SilentlyContinue
        throw "Port $port is already in use by another process (PID $($blocker.OwningProcess), $($p.Name)). Close it first."
    }
}

$backendCmd = "`$Host.UI.RawUI.WindowTitle = 'Cube Cam Backend'; Set-Location -LiteralPath '$backend'; & '$py' -m uvicorn cubecam.api.main:app --host $hostArg --port 8000"
$frontendCmd = "`$Host.UI.RawUI.WindowTitle = 'Cube Cam Frontend'; Set-Location -LiteralPath '$frontend'; & npm.cmd run dev -- --host $hostArg"

Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoExit', '-Command', $backendCmd)
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoExit', '-Command', $frontendCmd)

Write-Host ''
Write-Host "Backend:  http://$hostArg`:8000"
Write-Host "Frontend: $scheme`://$hostArg`:5173"
if (-not $LocalOnly) {
    $ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
        $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -ne '0.0.0.0'
    } | Select-Object -First 1).IPAddress
    if ($ip) {
        Write-Host "Phone (same Wi-Fi): $scheme`://$ip`:5173"
        if ($Https) {
            Write-Host "Install certs\rootCA.pem on the phone first to trust this HTTPS certificate."
        } else {
            Write-Host 'Note: live camera needs HTTPS; on http LAN use "Use a photo".'
        }
    }
}
Write-Host 'Close the two windows, or run .\start-cubecam.ps1 -Stop, to shut down.'
