# hwpRo 회원 출입구 HTTPS 인증서 만들기: 사내 인증 기관(루트) 하나와, 그 기관이 서명한 서버 인증서를 만든다 (bujaRo install/make-cert.ps1 과 같은 방식)
#
# hwpRo.exe --cert(시작 메뉴 › hwpRo › HTTPS 인증서)가 server/src/cert.ts 의 makeCert 로 부른다. 직접 돌릴 일은 없다
#   -Names: 회원이 주소창에 치는 이름·IP 모두(이 PC 이름·사설 IP·공인 IP·도메인)
#   pfx 비밀번호는 환경 변수 HWPRO_PFX_PASS 로 받는다(명령 줄에 남지 않게)
# 만든 것
#   hwpRo-root.cer : 사내 인증 기관. 회원 PC·폰의 「신뢰할 수 있는 루트 인증 기관」에 넣는다(http://<IP>:8788/ca 안내)
#   server.pfx     : 서버 인증서
# 루트의 비밀 열쇠는 만든 뒤 지운다(새로 필요하면 다시 만들고 각 기기에 새 루트를 다시 넣는다)
param(
  [Parameter(Mandatory = $true)][string[]]$Names,
  [Parameter(Mandatory = $true)][string]$Out,
  [int]$Years = 5
)
$ErrorActionPreference = 'Stop'
$pw = ConvertTo-SecureString $env:HWPRO_PFX_PASS -AsPlainText -Force
New-Item -ItemType Directory -Force -Path $Out | Out-Null

$dns = @($Names | Where-Object { $_ -notmatch '^\d{1,3}(\.\d{1,3}){3}$' })
$ips = @($Names | Where-Object { $_ -match '^\d{1,3}(\.\d{1,3}){3}$' })
$san = @()
if ($dns.Count) { $san += ($dns | ForEach-Object { "DNS=$_" }) }
if ($ips.Count) { $san += ($ips | ForEach-Object { "IPAddress=$_" }) }
$sanText = '2.5.29.17={text}' + ($san -join '&')

$root = New-SelfSignedCertificate -Subject 'CN=hwpRo 사내 인증 기관' -KeyUsage CertSign, CRLSign, DigitalSignature `
  -TextExtension @('2.5.29.19={critical}{text}ca=1&pathlength=0') -KeyExportPolicy Exportable `
  -NotAfter (Get-Date).AddYears($Years + 1) -CertStoreLocation 'Cert:\CurrentUser\My'
$server = New-SelfSignedCertificate -Subject "CN=$($Names[0])" -Signer $root -KeyExportPolicy Exportable `
  -TextExtension @($sanText, '2.5.29.37={text}1.3.6.1.5.5.7.3.1') -NotAfter (Get-Date).AddYears($Years) `
  -CertStoreLocation 'Cert:\CurrentUser\My'

Export-Certificate -Cert $root -FilePath (Join-Path $Out 'hwpRo-root.cer') | Out-Null
Export-PfxCertificate -Cert $server -FilePath (Join-Path $Out 'server.pfx') -Password $pw -ChainOption BuildChain | Out-Null

# 이 컴퓨터의 개인 저장소에서는 지운다 — 파일로만 남긴다
Remove-Item -Path "Cert:\CurrentUser\My\$($server.Thumbprint)"
Remove-Item -Path "Cert:\CurrentUser\My\$($root.Thumbprint)"
Write-Host "만들었습니다: $Out"
