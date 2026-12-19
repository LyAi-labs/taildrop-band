# Records the default microphone until lyai-voz.stop appears (or 5 min). Started by the LyAiVoz scheduled task.
$u = $env:USERPROFILE; $log = "$u\lyai-voz.log"; $out = "$u\lyai-voz.m4a"; $ok = "$u\lyai-voz.ok"; $stop = "$u\lyai-voz.stop"; $lvl = "$u\lyai-voz.lvl"; $raw = "$u\lyai-voz.niv"
try {
Remove-Item $out, $ok, $stop, $lvl, $raw, "$u\lyai-voz-seg*.wav" -ErrorAction SilentlyContinue
$ff = (Get-Command ffmpeg).Source
$lst = & $ff -hide_banner -list_devices true -f dshow -i dummy 2>&1 | Out-String -Width 4096
$mic = ([regex]'\(audio\)\s*\r?\n[^\n]*Alternative name "([^"]+)"').Match($lst).Groups[1].Value
"$(Get-Date) mic=[$mic]" | Out-File $log
if (-not $mic) { "sin microfono`n$lst" | Out-File $log -Append; "ERROR sin microfono" | Out-File $ok; exit }
$psi = New-Object System.Diagnostics.ProcessStartInfo $ff
$psi.Arguments = "-hide_banner -loglevel error -y -f dshow -i audio=`"$mic`" -ac 1 -ar 16000 -af asetnsamples=n=1600,astats=metadata=1:reset=1,ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file=lyai-voz.niv:direct=1 -c:a aac -b:a 64k -t 300 `"$out`" -ac 1 -ar 16000 -c:a pcm_s16le -t 300 -f segment -segment_time 3 -reset_timestamps 1 `"$u\lyai-voz-seg%03d.wav`""
$psi.WorkingDirectory = $u; $psi.UseShellExecute = $false; $psi.RedirectStandardInput = $true; $psi.RedirectStandardError = $true; $psi.CreateNoWindow = $true
$p = [System.Diagnostics.Process]::Start($psi)
# Niveles RMS cada 100 ms: ffmpeg los vuelca en lyai-voz.niv; aquí quedan los 24 últimos en lyai-voz.lvl (lo lee el mod).
while (-not $p.HasExited -and -not (Test-Path $stop)) {
  Start-Sleep -Milliseconds 200
  try {
    $fs = [System.IO.File]::Open($raw, 'Open', 'Read', 'ReadWrite'); $sr = New-Object System.IO.StreamReader $fs
    if ($fs.Length -gt 8192) { $fs.Seek(-8192, 'End') | Out-Null }
    $t = $sr.ReadToEnd(); $sr.Close()
    $v = [regex]::Matches($t, 'RMS_level=(-?[0-9.]+|-inf)') | ForEach-Object { $x = $_.Groups[1].Value; if ($x -eq '-inf') { '-90' } else { ([double]$x).ToString('0.0', [Globalization.CultureInfo]::InvariantCulture) } }
    if ($v) { ($v | Select-Object -Last 64) -join ' ' | Set-Content -NoNewline $lvl }
  } catch {}
}
if (-not $p.HasExited) { $p.StandardInput.Write('q'); $p.StandardInput.Flush(); $p.WaitForExit(10000) | Out-Null }
"grabado exit=$($p.ExitCode) err=$($p.StandardError.ReadToEnd())" | Out-File $log -Append
"OK" | Out-File $ok
} catch { $_ | Out-File $log -Append; "ERROR $_" | Out-File $ok }
