# hwpRo 회원 출입구 HTTPS 인증서 만들기: 사내 인증 기관(루트) 하나와, 그 기관이 서명한 서버 인증서를 만든다 (bujaRo make-cert.ps1 과 같은 방식, H36)
#
# hwpRo.exe --cert(시작 메뉴 › hwpRo › HTTPS 인증서)·설정 화면·설치 때 자동이 server/src/cert.ts 의 makeCert 로 부른다. 직접 돌릴 일은 없다
#   -Names: 회원이 주소창에 치는 이름·IP 모두(이 PC 이름·사설 IP·공인 IP·도메인)
#   -Out: 새로 만든 것을 둘 폴더(만드는-중-…), -RootDir: 있던 기관 열쇠가 있는 곳(작업 폴더\cert)
#   pfx 비밀번호는 환경 변수 HWPRO_PFX_PASS 로 받는다(명령 줄에 남지 않게)
# 만든 것(Out)
#   hwpRo-root.cer : 사내 인증 기관. 회원 PC·폰의 「신뢰할 수 있는 루트 인증 기관」에 넣는다(http://<IP>:8788/ca 안내)
#   server.pfx     : 서버 인증서
#   hwpRo-root.pfx·hwpRo-root.key : 기관을 새로 만들었을 때만 — 기관 비밀 열쇠와, 그 비밀번호를 Windows(DPAPI · 이 컴퓨터)로 잠근 것
# 기관 열쇠가 있으면 그것으로 서버 인증서만 새로 만든다 — 회원 기기는 다시 넣지 않아도 된다.
# 없거나 · 풀리지 않거나(다른 컴퓨터) · 기관이 곧 끝나거나 · -NewRoot 면 기관부터 새로 만든다 — 모든 기기가 새 기관을 다시 넣어야 한다.
# 서버 인증서는 800일 — 아이폰(iOS 13 부터)은 825일을 넘는 TLS 서버 인증서를 믿지 않는다(Apple 103769). 기관은 10년.
# 마지막 줄에 ROOT=NEW(새 기관) 또는 ROOT=KEPT(있던 기관)를 찍는다 — cert.ts 가 읽는다
param(
  [Parameter(Mandatory = $true)][string[]]$Names,
  [Parameter(Mandatory = $true)][string]$Out,
  [Parameter(Mandatory = $true)][string]$RootDir,
  [int]$Days = 800,
  [switch]$NewRoot
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$pw = ConvertTo-SecureString $env:HWPRO_PFX_PASS -AsPlainText -Force
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$store = 'Cert:\CurrentUser\My'
# 있던 기관 열쇠는 RootDir(작업 폴더\cert)에서 읽고, 새로 만든 것은 모두 Out 에 쓴다(cert.ts 가 옮긴다)
$rootCer = Join-Path $Out 'hwpRo-root.cer'
$rootPfx = Join-Path $RootDir 'hwpRo-root.pfx'
$rootKey = Join-Path $RootDir 'hwpRo-root.key'

$dns = @($Names | Where-Object { $_ -notmatch '^\d{1,3}(\.\d{1,3}){3}$' })
$ips = @($Names | Where-Object { $_ -match '^\d{1,3}(\.\d{1,3}){3}$' })
$san = @()
if ($dns.Count) { $san += ($dns | ForEach-Object { "DNS=$_" }) }
if ($ips.Count) { $san += ($ips | ForEach-Object { "IPAddress=$_" }) }
$sanText = '2.5.29.17={text}' + ($san -join '&')

# 있던 기관 — 비밀번호를 풀어 잠깐 개인 저장소에 올린다. 서버 인증서보다 먼저 끝나면 쓰지 않는다
$root = $null
if (-not $NewRoot -and (Test-Path $rootPfx) -and (Test-Path $rootKey)) {
  try {
    $blob = [Convert]::FromBase64String((Get-Content -Path $rootKey -Raw).Trim())
    $plain = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($blob, $null, 'LocalMachine'))
    $root = @(Import-PfxCertificate -FilePath $rootPfx -CertStoreLocation $store -Password (ConvertTo-SecureString $plain -AsPlainText -Force))[0]
    if (-not $root.HasPrivateKey -or $root.NotAfter -lt (Get-Date).AddDays($Days + 30)) {
      Remove-Item -Path "$store\$($root.Thumbprint)"
      $root = $null
    }
  } catch {
    $root = $null
  }
}
$kept = $null -ne $root
if (-not $kept) {
  $root = New-SelfSignedCertificate -Subject 'CN=hwpRo 사내 인증 기관' -KeyUsage CertSign, CRLSign, DigitalSignature `
    -TextExtension @('2.5.29.19={critical}{text}ca=1&pathlength=0') -KeyExportPolicy Exportable `
    -NotAfter (Get-Date).AddYears(10) -CertStoreLocation $store
  $bytes = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $secret = [Convert]::ToBase64String($bytes)
  $rootPfx = Join-Path $Out 'hwpRo-root.pfx'
  $rootKey = Join-Path $Out 'hwpRo-root.key'
  Export-PfxCertificate -Cert $root -FilePath $rootPfx -Password (ConvertTo-SecureString $secret -AsPlainText -Force) -ChainOption EndEntityCertOnly | Out-Null
  $locked = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($secret), $null, 'LocalMachine')
  Set-Content -Path $rootKey -Value ([Convert]::ToBase64String($locked)) -Encoding Ascii
}
if (-not $kept -or -not (Test-Path $rootCer)) { Export-Certificate -Cert $root -FilePath $rootCer | Out-Null }

$until = (Get-Date).AddDays($Days)
if ($until -gt $root.NotAfter.AddDays(-1)) { $until = $root.NotAfter.AddDays(-1) }
$server = New-SelfSignedCertificate -Subject "CN=$($Names[0])" -Signer $root -KeyExportPolicy Exportable `
  -TextExtension @($sanText, '2.5.29.37={text}1.3.6.1.5.5.7.3.1') -NotAfter $until `
  -CertStoreLocation $store
Export-PfxCertificate -Cert $server -FilePath (Join-Path $Out 'server.pfx') -Password $pw -ChainOption BuildChain | Out-Null

# 이 컴퓨터의 개인 저장소에서는 지운다 — 파일로만 남긴다
Remove-Item -Path "$store\$($server.Thumbprint)"
Remove-Item -Path "$store\$($root.Thumbprint)"
Write-Host "만들었습니다: $Out (서버 인증서는 $($until.ToString('yyyy-MM-dd')) 까지)"
Write-Output $(if ($kept) { 'ROOT=KEPT' } else { 'ROOT=NEW' })
