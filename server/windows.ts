import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const TASK = 'KakeiboServer'
const programDir = () => join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Kakeibo')
export const windowsDataDir = () => join(process.env.ProgramData ?? 'C:\\ProgramData', 'Kakeibo')

const quote = (s: string) => `'${s.replaceAll("'", "''")}'`

const powershell = (script: string) => {
  // 日本語を含むため、文字コードに左右されない UTF-16LE の Base64 で渡す
  const encoded = Buffer.from(`$ErrorActionPreference='Stop'\n$ProgressPreference='SilentlyContinue'\n${script}`, 'utf16le')
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded.toString('base64')], {
    stdio: ['ignore', 'inherit', 'inherit'],
  })
}

const stopTask = `
if (Get-ScheduledTask -TaskName ${TASK} -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName ${TASK}
  Unregister-ScheduledTask -TaskName ${TASK} -Confirm:$false
}
Get-Process | Where-Object { $_.Path -eq $exe } | Stop-Process -Force
Remove-NetFirewallRule -Name ${TASK} -ErrorAction SilentlyContinue`

const variables = () => `
$dir = ${quote(programDir())}
$exe = Join-Path $dir 'kakeibo-server.exe'
$data = ${quote(windowsDataDir())}
$link = Join-Path $env:ProgramData 'Microsoft\\Windows\\Start Menu\\Programs\\家計簿サーバー.url'`

/** 管理者権限で実行する。既に入っている場合は、データを残したまま更新する */
export const install = (port: number, adminPort: number) =>
  powershell(`${variables()}
${stopTask}
New-Item -ItemType Directory -Force $dir, $data | Out-Null
for ($i = 0; ; $i++) {
  try { Copy-Item -Force ${quote(process.execPath)} $exe; break } catch { if ($i -ge 10) { throw }; Start-Sleep 1 }
}
# 家計データと DuckDNS のトークンを読めるのを、SYSTEM・管理者・サービス用アカウントに限る
icacls $data /inheritance:r /grant '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M' | Out-Null
if ($LASTEXITCODE) { throw 'データフォルダーの権限を設定できません' }
# 同じ LAN の端末からの接続だけを許可する
New-NetFirewallRule -Name ${TASK} -DisplayName '家計簿サーバー' -Direction Inbound -Action Allow -Protocol TCP -LocalPort ${port} -RemoteAddress LocalSubnet -Program $exe | Out-Null
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName ${TASK} -Description '家計簿の同期' -Settings $settings \`
  -Action (New-ScheduledTaskAction -Execute $exe -Argument 'run') \`
  -Trigger (New-ScheduledTaskTrigger -AtStartup) \`
  -Principal (New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount) | Out-Null
Set-Content -Path $link -Encoding ASCII -Value "[InternetShortcut]\`r\`nURL=http://127.0.0.1:${adminPort}/"
Start-ScheduledTask -TaskName ${TASK}`)

/** 管理者権限で実行する。家計データは残す */
export const uninstall = () =>
  powershell(`${variables()}
${stopTask}
Remove-Item -Force -ErrorAction SilentlyContinue $link
if (Test-Path $exe) { Remove-Item -Force $exe }
Write-Output "削除しました。家計データは $data に残しています。"`)

/** 管理者の確認画面を出して install を実行し、終わったら管理画面を開く */
export const installInteractively = (adminPort: number) =>
  powershell(`
$p = Start-Process -FilePath ${quote(process.execPath)} -ArgumentList 'install' -Verb RunAs -Wait -PassThru
if ($p.ExitCode) { throw 'インストールに失敗しました' }
for ($i = 0; $i -lt 30; $i++) {
  try { Invoke-WebRequest -UseBasicParsing http://127.0.0.1:${adminPort}/ | Out-Null; break } catch { Start-Sleep 1 }
}
Start-Process http://127.0.0.1:${adminPort}/`)
