# Run the installer the way a person does: open it and press the default button on every page.
param([string]$Setup)
$shell = New-Object -ComObject WScript.Shell
$p = Start-Process $Setup -PassThru
$end = (Get-Date).AddMinutes(4)
while (-not $p.HasExited -and (Get-Date) -lt $end) {
  Start-Sleep -Seconds 4
  if ($shell.AppActivate($p.Id)) {
    Start-Sleep -Milliseconds 500
    $p.Refresh()
    "page open: $($p.MainWindowTitle)"
    $shell.SendKeys('{ENTER}')
  }
}
if (-not $p.HasExited) {
  "installer did not finish"
  & powershell -ExecutionPolicy Bypass -File windows-look.ps1
  Stop-Process -Id $p.Id -Force
  exit 1
}
"installer finished with code $($p.ExitCode)"
exit $p.ExitCode
