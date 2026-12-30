# Used only without a working Node.js 24+ on PATH. Keep ASCII for Windows PowerShell 5.1.
param([Parameter(Mandatory)][ValidateSet('install','uninstall')][string]$Action)
$ErrorActionPreference = 'Stop'
# A fresh profile may have no module discovery cache.
Import-Module ($PSHOME + '\Modules\Microsoft.PowerShell.Management\Microsoft.PowerShell.Management.psd1')
Import-Module ($PSHOME + '\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1')
$version = 'v24.24.0'
# https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
$hashes = @{
    'x64' = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'
    'arm64' = 'd195496fd982b3eb399836039a4e94a110c887aa500d33ac3e4c0a4f347de096'
}
$arch = switch ($env:PROCESSOR_ARCHITECTURE) {
    'AMD64' { 'x64' }
    'ARM64' { 'arm64' }
    default { throw 'Install a supported 64-bit Node.js 24+ runtime first.' }
}
$cached = Join-Path $env:LOCALAPPDATA 'Rallumi Preview\runtime\node.exe'
# Run outside the installation so Windows can release and delete the cached executable.
$temp = Join-Path ([IO.Path]::GetTempPath()) ('rallumi-' + [guid]::NewGuid())
$node = Join-Path $temp 'node.exe'
New-Item -ItemType Directory -Path $temp | Out-Null
try {
    if (Test-Path -LiteralPath $cached -PathType Leaf) {
        Copy-Item -LiteralPath $cached -Destination $node
    } elseif ($Action -eq 'install' -or (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'Rallumi Preview') -PathType Container)) {
        Write-Host "Downloading Node.js $version from nodejs.org..."
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 180 -Uri "https://nodejs.org/dist/$version/win-$arch/node.exe" -OutFile $node
    } else {
        throw 'No Rallumi installation found.'
    }
    $stream = [IO.File]::OpenRead($node)
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $actual = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '')
    } finally {
        $sha.Dispose()
        $stream.Dispose()
    }
    if ($actual -ne $hashes[$arch]) {
        throw 'Node.js SHA-256 mismatch. No executable was started.'
    }
    & $node (Join-Path $PSScriptRoot 'windows.mjs') $Action --portable
    exit $LASTEXITCODE
} finally {
    if (Test-Path -LiteralPath $node) { Remove-Item -LiteralPath $node }
    [IO.Directory]::Delete($temp)
}
