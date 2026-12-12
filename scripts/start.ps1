<#
  Starts Local Media Viewer. Press Ctrl+C to stop.
  Usage: .\scripts\start.ps1 [-- --no-browser] [--port 3210]

  The work happens in launcher.mjs. This wrapper calls no cmdlets: in pwsh 7 the first cmdlet
  call can take several seconds (spike S1).
#>
& node "$PSScriptRoot\launcher.mjs" @args
exit $LASTEXITCODE
