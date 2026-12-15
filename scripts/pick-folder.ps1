<#
  Folder picker for Local Media Viewer (spec 5.2).

  Run with -STA. Prints exactly one JSON line to stdout:
    {"status":"selected","path":"D:\\Photos","driveType":"Fixed"}
    {"status":"cancelled"}
    {"status":"error","message":"..."}

  The arguments are a starting folder chosen by the server and the purpose: 'root' (spec 5.2) or
  'export' (spec 18.6), which changes the title and shows the new-folder button. Request data is
  never passed here.

  This script deliberately calls no cmdlets (Test-Path, New-Object, ConvertTo-Json, ...).
  In pwsh 7 the first cmdlet call triggers module discovery across PSModulePath, which took
  4-5 s on the development PC (spike S1). Plain .NET calls start in about 0.5 s.
#>
param(
  [string]$StartAt = '',
  [string]$Purpose = 'root'
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$traceOn = [Environment]::GetEnvironmentVariable('LMV_PICKER_TRACE') -eq '1'
$processStart = [System.Diagnostics.Process]::GetCurrentProcess().StartTime
function Write-Trace([string]$Step) {
  if ($traceOn) {
    $ms = ([DateTime]::Now - $processStart).TotalMilliseconds
    [Console]::Error.WriteLine(('trace {0,-15} process+{1,6:N0} ms' -f $Step, $ms))
  }
}
Write-Trace 'script-start'

function ConvertTo-JsonString([string]$Value) {
  $sb = [System.Text.StringBuilder]::new('"')
  foreach ($c in $Value.ToCharArray()) {
    switch ($c) {
      '"' { [void]$sb.Append('\"') }
      '\' { [void]$sb.Append('\\') }
      default {
        if ([int]$c -lt 0x20) { [void]$sb.Append(('\u{0:x4}' -f [int]$c)) }
        else { [void]$sb.Append($c) }
      }
    }
  }
  [void]$sb.Append('"')
  return $sb.ToString()
}

function Write-Result([string[]]$Pairs) {
  # $Pairs: key1, value1, key2, value2, ...
  $parts = for ($i = 0; $i -lt $Pairs.Length; $i += 2) {
    (ConvertTo-JsonString $Pairs[$i]) + ':' + (ConvertTo-JsonString $Pairs[$i + 1])
  }
  [Console]::Out.WriteLine('{' + ($parts -join ',') + '}')
  [Console]::Out.Flush()
}

function Get-DriveTypeName([string]$Path) {
  if ($Path.StartsWith('\\')) { return 'Network' }
  $root = [System.IO.Path]::GetPathRoot($Path)
  return [System.IO.DriveInfo]::new($root).DriveType.ToString()
}

$exitCode = 0
$owner = $null
try {
  # Windows PowerShell 5.1 cannot load by short name, so fall back to Add-Type there (fast in 5.1).
  try { [void][System.Reflection.Assembly]::Load('System.Windows.Forms') }
  catch { Add-Type -AssemblyName System.Windows.Forms }
  Write-Trace 'winforms-loaded'
  [System.Windows.Forms.Application]::EnableVisualStyles()

  # Hidden top-most owner window so the dialog opens in front of the browser.
  $owner = [System.Windows.Forms.Form]::new()
  $owner.ShowInTaskbar = $false
  $owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
  $owner.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
  $owner.Left = -32000
  $owner.Top = -32000
  $owner.Width = 1
  $owner.Height = 1
  $owner.Opacity = 0
  $owner.Show()
  # After Show(): set before it, Windows drops the flag, and the dialog opens behind the browser.
  $owner.TopMost = $true
  $owner.Activate()
  Write-Trace 'owner-shown'

  $dialog = [System.Windows.Forms.FolderBrowserDialog]::new()
  if ($Purpose -eq 'export') {
    $dialog.Description = 'Choose where to save the video'
    $dialog.ShowNewFolderButton = $true
  }
  else {
    $dialog.Description = 'Choose a folder to browse'
    $dialog.ShowNewFolderButton = $false
  }
  $props = $dialog.GetType().GetProperties().Name
  if ($props -contains 'UseDescriptionForTitle') { $dialog.UseDescriptionForTitle = $true }
  if ($StartAt -and [System.IO.Directory]::Exists($StartAt)) {
    if ($props -contains 'InitialDirectory') { $dialog.InitialDirectory = $StartAt }
    $dialog.SelectedPath = $StartAt
  }

  Write-Trace 'show-dialog'
  $result = $dialog.ShowDialog($owner)
  Write-Trace 'dialog-closed'
  if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $dialog.SelectedPath) {
    Write-Result @('status', 'selected', 'path', $dialog.SelectedPath, 'driveType', (Get-DriveTypeName $dialog.SelectedPath))
  }
  else {
    Write-Result @('status', 'cancelled')
  }
}
catch {
  Write-Result @('status', 'error', 'message', $_.Exception.Message)
  $exitCode = 1
}
finally {
  if ($owner) { $owner.Dispose() }
}
exit $exitCode
