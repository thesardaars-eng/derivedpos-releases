# Save a picture of the screen and print the text of every installer window.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$img = New-Object System.Drawing.Bitmap $b.Width, $b.Height
[System.Drawing.Graphics]::FromImage($img).CopyFromScreen(0, 0, 0, 0, $img.Size)
$img.Save("screen.png")
$root = [System.Windows.Automation.AutomationElement]::RootElement
foreach ($w in $root.FindAll('Children', [System.Windows.Automation.Condition]::TrueCondition)) {
  if ($w.Current.Name -match 'DerivedPOS') {
    "WINDOW: $($w.Current.Name)"
    foreach ($c in $w.FindAll('Descendants', [System.Windows.Automation.Condition]::TrueCondition)) { if ($c.Current.Name) { "   $($c.Current.ControlType.ProgrammaticName): $($c.Current.Name)" } }
  }
}
Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'DerivedPOS|Un_|uninstall|Au_|Setup' } | ForEach-Object { "PROCESS: $($_.Name) $($_.CommandLine)" }
