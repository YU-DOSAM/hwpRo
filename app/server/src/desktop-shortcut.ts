// 회원 PC 바탕 화면에 「hwpRo」 아이콘을 만드는 .cmd 를 내려준다 — 로그인 화면의 「바탕 화면 아이콘 만들기」(로그인 없이, H28)
//
// .cmd 는 PowerShell 글을 통째로 품고 자기 자신을 읽어 돌린다. 아이콘은 크롬(없으면 엣지)을 --app=<들어온 주소> 로 띄운다.
// 주소창 없는 창으로 열리고, 화면은 홈 화면 앱과 같이 다룬다(로그인 7일 유지). hwpRo 전용 브라우저 프로필(%LOCALAPPDATA%\hwpRo\browser)로 띄워
// 보통 크롬이 켜져 있어도 화면 가득 열린다(bujaRo 와 같게). 관리자 권한은 필요 없다(이 사용자 바탕 화면에만)
const MARK = '#HWPRO-PS#';
/** 들어온 주소. 이름·IPv4·[IPv6] 에 포트. 그 밖의 글은 명령에 넣지 않는다 */
const HOST = /^(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/;

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$caption = 'hwpRo 바탕 화면 아이콘'
$Url = '__URL__'
$nl = [Environment]::NewLine
$pf86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
try {
  # 브라우저. 크롬, 없으면 엣지
  $appPath = { param($exe) foreach ($root in 'HKCU:', 'HKLM:') { $v = (Get-ItemProperty "$root\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$exe" -ErrorAction SilentlyContinue).'(default)'; if ($v) { $v } } }
  $candidates = @(& $appPath 'chrome.exe') + @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "$pf86\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  ) + @(& $appPath 'msedge.exe') + @(
    "$pf86\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
  )
  $browser = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  if (-not $browser) { throw '크롬이나 엣지를 찾지 못했습니다. 크롬을 먼저 설치하세요.' }

  $dir = Join-Path $env:LOCALAPPDATA 'hwpRo'
  # hwpRo 전용 브라우저 프로필(bujaRo 와 같게). 늘 따로 켜지므로 --start-maximized 가 먹는다 — 보통 크롬이 켜져 있으면 그 크롬이 창을 받아 무시했다(2026-12-17)
  $prof = Join-Path $dir 'browser'
  New-Item -ItemType Directory -Force $prof | Out-Null
  $ico = Join-Path $dir 'hwpRo.ico'
  [IO.File]::WriteAllBytes($ico, [Convert]::FromBase64String('__ICO__'))

  $desktop = [Environment]::GetFolderPath('Desktop')
  $sh = New-Object -ComObject WScript.Shell
  $lnk = $sh.CreateShortcut((Join-Path $desktop 'hwpRo.lnk'))
  $lnk.TargetPath = $browser
  # 처음부터 화면 가득(크롬·엣지 모두 실측)
  $lnk.Arguments = '--user-data-dir="' + $prof + '" --no-first-run --no-default-browser-check --start-maximized --app=' + $Url
  $lnk.WorkingDirectory = Split-Path -Parent $browser
  $lnk.IconLocation = "$ico,0"
  $lnk.Description = "hwpRo — $Url"
  $lnk.Save()

  [System.Windows.Forms.MessageBox]::Show("바탕 화면에 「hwpRo」 아이콘을 만들었습니다.$($nl)$($nl)이 아이콘으로 열면 주소창 없는 창으로 열리고, 로그인이 7일 동안 남습니다.$($nl)$($nl)주소: $Url", $caption, 'OK', 'Information') | Out-Null
} catch {
  [System.Windows.Forms.MessageBox]::Show("아이콘을 만들지 못했습니다. $($_.Exception.Message)", $caption, 'OK', 'Error') | Out-Null
  exit 1
}
`;

/** 들어온 주소(Host)가 명령에 넣어도 되는 모양인지 */
export const shortcutHostOk = (host: string) => HOST.test(host);

/** 내려줄 .cmd 글. url 은 `http(s)://<검사한 Host>/`, ico 는 아이콘 파일 */
export function shortcutCmd(url: string, ico: Buffer): string {
  const head = [
    '@echo off',
    'rem hwpRo desktop icon maker - creates "hwpRo" on this user\'s desktop (opens hwpRo in an app window). No admin rights needed.',
    'chcp 65001 >nul',
    'set "HWPRO_SELF=%~f0"',
    // 표지 글을 둘로 나눠 적는다. 이 줄 자신이 표지로 찾히지 않게
    `powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText($env:HWPRO_SELF,[Text.Encoding]::UTF8); $i=$s.IndexOf('${MARK.slice(0, 6)}'+'${MARK.slice(6)}'); & ([ScriptBlock]::Create($s.Substring($i)))"`,
    'exit /b',
    MARK,
  ];
  const body = SCRIPT.replace('__URL__', () => url).replace('__ICO__', () => ico.toString('base64'));
  return `${head.join('\r\n')}${body.replace(/\r?\n/g, '\r\n')}`;
}
