$log = "$env:USERPROFILE\lyai-clip.log"
try {
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$o = "$env:USERPROFILE\lyai-clip.png"
$x = "$env:USERPROFILE\lyai-clip-texto.txt"
$t = "$env:USERPROFILE\lyai-clip.txt"
Remove-Item $o, $x, $t -ErrorAction SilentlyContinue
$d = [System.Windows.Forms.Clipboard]::GetDataObject()
"$(Get-Date) sesion=$([System.Diagnostics.Process]::GetCurrentProcess().SessionId) formatos=$($d.GetFormats() -join ',')" | Out-File $log
$lista = @()
# Prioridad: archivos > texto > imagen (Office copia texto + bitmap: manda el texto)
if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
  foreach ($f in [System.Windows.Forms.Clipboard]::GetFileDropList()) { if (Test-Path -LiteralPath $f -PathType Leaf) { $lista += $f } }
} elseif ([System.Windows.Forms.Clipboard]::ContainsText()) {
  [System.IO.File]::WriteAllText($x, [System.Windows.Forms.Clipboard]::GetText(), (New-Object System.Text.UTF8Encoding $false))
  $lista += "TEXTO:$x"
} else {
  $i = [System.Windows.Forms.Clipboard]::GetImage()
  if ($i) { $i.Save($o, [System.Drawing.Imaging.ImageFormat]::Png); $lista += $o }
}
# El .txt se escribe el ultimo: es la senal de "terminado" que espera el mod.
[System.IO.File]::WriteAllLines($t, [string[]]$lista, (New-Object System.Text.UTF8Encoding $false))
"$($lista.Count) elemento(s)" | Out-File $log -Append
} catch { $_ | Out-File $log -Append }
