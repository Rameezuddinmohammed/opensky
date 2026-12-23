# Starts the built Opensky once on a clean Windows test machine and records
# how long its first window takes, then CPU and memory while it sits idle.
param(
  [Parameter(Mandatory)][string]$Root,
  [Parameter(Mandatory)][string]$Out,
  [int]$IdleSeconds = 60
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Run this on a hosted test machine.' }
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$exe = Join-Path $Root 'Opensky.exe'
$all = { Get-Process -Name Opensky -ErrorAction SilentlyContinue }
if (& $all) { throw 'Another Opensky is already running.' }
$watch = [Diagnostics.Stopwatch]::StartNew()
$main = Start-Process -FilePath $exe -PassThru
$window = $null
while ($watch.Elapsed.TotalSeconds -lt 60) {
  $window = & $all | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($window) { break }
  Start-Sleep -Milliseconds 50
}
$firstWindow = if ($window) { [int]$watch.Elapsed.TotalMilliseconds } else { $null }
# Let it settle, then measure a quiet stretch.
Start-Sleep -Seconds 10
$before = (& $all | Measure-Object -Property TotalProcessorTime -Sum).Sum
if (-not $before) { $before = 0 }
$cpuStart = (& $all | ForEach-Object { $_.TotalProcessorTime.TotalMilliseconds } | Measure-Object -Sum).Sum
Start-Sleep -Seconds $IdleSeconds
$procs = & $all
$cpuEnd = ($procs | ForEach-Object { $_.TotalProcessorTime.TotalMilliseconds } | Measure-Object -Sum).Sum
$cores = [Environment]::ProcessorCount
$result = [ordered]@{
  firstWindowMs = $firstWindow
  processes = @($procs).Count
  idleSeconds = $IdleSeconds
  idleCpuPercentOfOneCore = [math]::Round(100 * ($cpuEnd - $cpuStart) / ($IdleSeconds * 1000), 2)
  cores = $cores
  privateMemoryMB = [math]::Round((($procs | Measure-Object -Property PrivateMemorySize64 -Sum).Sum) / 1MB, 1)
  workingSetMB = [math]::Round((($procs | Measure-Object -Property WorkingSet64 -Sum).Sum) / 1MB, 1)
}
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds
$bitmap = New-Object Drawing.Bitmap $bounds.Width, $bounds.Height
[Drawing.Graphics]::FromImage($bitmap).CopyFromScreen($bounds.Location, [Drawing.Point]::Empty, $bounds.Size)
$bitmap.Save((Join-Path $Out 'packaged-app-idle.png'))
$result | ConvertTo-Json | Tee-Object -FilePath (Join-Path $Out 'packaged-app.json')
& $all | Stop-Process -Force
