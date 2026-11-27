# Run only on an ephemeral GitHub-hosted Windows runner. Scope network rules
# to this extracted app and test controller; restore the checkout tools at exit.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'This fixture requires a disposable GitHub-hosted Windows runner.'
}

$group = 'PiDone-Git-Acceptance-' + [guid]::NewGuid().ToString('N')
$controller = Join-Path $env:RUNNER_TEMP "$group.exe"
Copy-Item -LiteralPath (Get-Command node.exe).Source -Destination $controller
$installations = @(
    (Join-Path $env:ProgramFiles 'Git'),
    (Join-Path ${env:ProgramFiles(x86)} 'Git'),
    (Join-Path $env:LOCALAPPDATA 'Programs/Git')
)
$hidden = @{}
try {
    foreach ($original in $installations) {
        if (Test-Path -LiteralPath $original) {
            $backup = $original + '.' + $group
            Move-Item -LiteralPath $original -Destination $backup
            $hidden[$original] = $backup
        }
    }
    if (Get-Command git.exe -ErrorAction SilentlyContinue) {
        throw 'Unexpected host Git is still discoverable after hiding the standard installations.'
    }

    # Match destinations on all adapters, including ephemeral Hyper-V interfaces.
    # The fixture uses 127.0.0.1; keep the IPv4 and IPv6 loopback ranges available.
    $offHost = @('0.0.0.1-126.255.255.255', '128.0.0.0-255.255.255.255',
        '0:0:0:0:0:0:0:2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff')
    $profiles = Get-NetFirewallProfile -PolicyStore ActiveStore
    $active = @(Get-NetConnectionProfile | ForEach-Object {
        if ($_.NetworkCategory -eq 'DomainAuthenticated') { 'Domain' } else { $_.NetworkCategory.ToString() }
    })
    if (-not $active.Count -or @($profiles | Where-Object { $_.Name -in $active -and $_.Enabled -ne 'True' }).Count) {
        throw "The active Windows firewall profiles must be enabled to attest network isolation: $active"
    }

    $runtime = Join-Path $env:PACKAGE_ROOT 'runtime/git/win32-x64'
    $programs = @($controller) + @(Get-ChildItem -LiteralPath $runtime -Filter '*.exe' -Recurse -File |
        Select-Object -ExpandProperty FullName)
    foreach ($program in $programs) {
        New-NetFirewallRule -DisplayName "$group $program" -Group $group -Direction Outbound -Action Block `
          -Program $program -RemoteAddress $offHost -Profile Any -Enabled True | Out-Null
    }
    $installed = @(Get-NetFirewallRule -PolicyStore ActiveStore -Group $group -ErrorAction Stop)
    if ($installed.Count -ne $programs.Count) { throw 'Incomplete effective Windows network policy' }
    Write-Host "Blocked non-loopback IPv4/IPv6 egress for $($installed.Count) application executables"
    & $controller scripts/verify-git-package.mjs $env:PACKAGE_ROOT --in-place
    if ($LASTEXITCODE -ne 0) { throw "Package acceptance exited $LASTEXITCODE" }
} finally {
    try {
        Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    } finally {
        foreach ($original in $hidden.Keys) {
            Move-Item -LiteralPath $hidden[$original] -Destination $original
        }
        Remove-Item -LiteralPath $controller -Force
    }
}
