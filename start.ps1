$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

function Get-NodeCandidates {
    $list = New-Object System.Collections.Generic.List[string]
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) { $list.Add($cmd.Source) }
    foreach ($p in @(
        (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')
    )) {
        if (Test-Path $p) { $list.Add($p) }
    }
    $runtimeRoot = Join-Path $env:USERPROFILE '.dsh\dsh-runtimes'
    if (Test-Path $runtimeRoot) {
        $found = Get-ChildItem $runtimeRoot -Recurse -Filter node.exe -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -match '\\dependencies\\node\\bin\\node\.exe$' } |
            Sort-Object LastWriteTime -Descending |
            Select-Object -First 3
        foreach ($f in $found) { $list.Add($f.FullName) }
    }
    return $list | Select-Object -Unique
}

$node = $null
$nodeVersion = $null
$bestMajor = -1
foreach ($candidate in Get-NodeCandidates) {
    try {
        $v = & $candidate -p "process.versions.node" 2>$null
        if (-not $v) { continue }
        $major = [int]($v.Split('.')[0])
        if ($major -gt $bestMajor) {
            $bestMajor = $major
            $node = $candidate
            $nodeVersion = $v
        }
        if ($major -ge 24) {
            $node = $candidate
            $nodeVersion = $v
            break
        }
    } catch { }
}

if (-not $node) {
    Write-Host ""
    Write-Host "  XFrame needs Node.js 24 or newer." -ForegroundColor Red
    Write-Host "  Install it from https://nodejs.org/ and run this file again." -ForegroundColor Yellow
    Write-Host ""
    Read-Host "Press Enter to close"
    exit 1
}

if ($bestMajor -lt 24) {
    Write-Host "  Warning: Node.js $nodeVersion found. Automatic proxy support needs Node.js 24+." -ForegroundColor Yellow
    Write-Host "  The app may still work if X is directly reachable from this network." -ForegroundColor Yellow
    Write-Host ""
}

# Reuse an HTTP proxy configured in Windows. Node 24 can honour it for fetch().
$proxy = $env:HTTPS_PROXY
if (-not $proxy) {
    try {
        $settings = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction Stop
        if ($settings.ProxyEnable -eq 1 -and $settings.ProxyServer) {
            $server = [string]$settings.ProxyServer
            if ($server -match '=') {
                $map = @{}
                foreach ($part in $server.Split(';')) {
                    $kv = $part.Split('=', 2)
                    if ($kv.Count -eq 2) { $map[$kv[0].Trim().ToLower()] = $kv[1].Trim() }
                }
                $server = if ($map.ContainsKey('https')) { $map['https'] } elseif ($map.ContainsKey('http')) { $map['http'] } else { $null }
            }
            if ($server) {
                if ($server -notmatch '^[a-z]+://') { $server = "http://$server" }
                $proxy = $server
            }
        }
    } catch { }
}

if ($proxy) {
    $env:HTTPS_PROXY = $proxy
    $env:HTTP_PROXY = $proxy
    $env:NODE_USE_ENV_PROXY = '1'
    $env:NO_PROXY = 'localhost,127.0.0.1,::1'
    Write-Host "  Network proxy: $proxy" -ForegroundColor DarkGray
}

$port = 5180
if ($env:PORT) {
    try { $port = [int]$env:PORT } catch { }
}
$url = "http://127.0.0.1:$port"

# If an instance is already listening, just open it.
$running = $false
try {
    $client = New-Object System.Net.Sockets.TcpClient
    $async = $client.BeginConnect('127.0.0.1', $port, $null, $null)
    if ($async.AsyncWaitHandle.WaitOne(300)) {
        $client.EndConnect($async)
        $running = $true
    }
    $client.Close()
} catch { }

if ($running) {
    Write-Host "  XFrame is already running at $url" -ForegroundColor Green
    Start-Process $url
    Start-Sleep -Seconds 2
    exit 0
}

Write-Host "  Starting XFrame with Node.js $nodeVersion" -ForegroundColor DarkGray
Start-Job -ScriptBlock {
    param($targetUrl)
    Start-Sleep -Milliseconds 1500
    Start-Process $targetUrl
} -ArgumentList $url | Out-Null

& $node server.mjs
