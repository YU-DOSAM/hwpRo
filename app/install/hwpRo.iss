; hwpRo 원클릭 설치 파일(Inno Setup 6). 서버 exe·화면·사용 설명서를 놓고, 작업 폴더·포트·회원 접속(방화벽)을 정하고, 로그인하면 창 없이 켜지게 한다 (bujaRo install/bujaRo.iss 방식)
;
; 만드는 법: npm run setup (install\build-setup.mjs 가 꾸러미를 만들고 판 번호(package.json)를 넘겨 이 파일을 만든다) → release\hwpRo-setup-<판>.exe
;
; 새로 깔 때: 설치 폴더·작업 폴더·포트(마스터 8787, 회원 8788)·다른 PC 허용(방화벽, 모든 네트워크)
; 새 판을 올릴 때(settings.json 이 이미 있으면): 묻지 않고 서버를 끄고 프로그램 파일만 바꾼 뒤 다시 켠다. 작업 폴더(문서·회원·백업)는 그대로
; 지울 때: 서버를 끄고 프로그램 파일·방화벽 규칙만 지운다. 작업 폴더는 남긴다
; 서버는 로그인한 사람의 권한으로 돈다(시작 프로그램 · 바탕화면 아이콘). 설치 끝의 [hwpRo 켜고 열기]도 설치한 사람(관리자 권한 아님)으로 띄운다 (사용자 결정 2026-11-27)

#ifndef AppVer
  #define AppVer "1.0.0"
#endif
#ifndef Src
  #define Src AddBackslash(SourcePath) + "..\release\hwpRo"
#endif
#ifndef OutDir
  #define OutDir AddBackslash(SourcePath) + "..\release"
#endif

[Setup]
AppId={{51E63EF5-F4CB-43B7-9DD6-4B5DE798AE35}
AppName=hwpRo
AppVersion={#AppVer}
AppVerName=hwpRo {#AppVer}
AppPublisher=hwpRo
DefaultDirName={autopf}\hwpRo
DefaultGroupName=hwpRo
DisableProgramGroupPage=yes
UsePreviousAppDir=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; Windows 10 · Server 2016 이상만. 서버 exe 를 만드는 Node(26)가 8.1 이하를 지원하지 않는다. 낮으면 설치를 시작하지 않는다(bujaRo 와 같게, 2026-12-17)
MinVersion=10.0
OutputDir={#OutDir}
OutputBaseFilename=hwpRo-setup-{#AppVer}
Compression=lzma2/ultra64
SolidCompression=yes
; 설치 화면(bujaRo 와 같게, 2026-12-17): Windows 11 모양(밝은/어두운 모드를 따른다), 마침 화면 왼쪽 그림(icon\make-setup-images.py), 왼쪽 아래 판 번호([Messages] BeveledLabel).
; 오른쪽 위 작은 그림은 두지 않는다(bujaRo 에서 너무 오른쪽에 크게 보였다)
WizardStyle=modern dynamic windows11
WizardSmallImageFile=
WizardImageFile=icon\setup\large-164.png,icon\setup\large-205.png,icon\setup\large-246.png,icon\setup\large-328.png
CloseApplications=no
UninstallDisplayName=hwpRo
UninstallDisplayIcon={app}\hwpRo.exe
; 설치 파일·exe·바로가기 아이콘은 install\icon\hwpRo.ico(로고, install\make-icon.mjs 가 만든다). exe 에는 build-package.mjs 가 넣는다
SetupIconFile=icon\hwpRo.ico

[Languages]
Name: "ko"; MessagesFile: "compiler:Languages\Korean.isl"

[Messages]
BeveledLabel=hwpRo {#AppVer}

[InstallDelete]
; 판을 올릴 때 옛 화면 파일이 쌓이지 않게(이름에 해시가 붙어 바뀐다)
Type: filesandordirs; Name: "{app}\dist"

[Files]
Source: "{#Src}\hwpRo.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Src}\dist\*"; DestDir: "{app}\dist"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Src}\vendor\*"; DestDir: "{app}\vendor"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Src}\docs\*"; DestDir: "{app}\docs"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Src}\tools\*"; DestDir: "{app}\tools"; Flags: ignoreversion

[Icons]
; 바로가기는 창을 최소화해 띄운다(서버는 창 없이 돌고, 켜는 동안만 작업 표시줄에 잠깐 보인다)
Name: "{group}\hwpRo"; Filename: "{app}\hwpRo.exe"; Parameters: "--open"; Flags: runminimized
Name: "{group}\hwpRo 끄기"; Filename: "{app}\hwpRo.exe"; Parameters: "--stop"; Flags: runminimized
Name: "{group}\지금 백업"; Filename: "{app}\tools\backup.cmd"; IconFilename: "{app}\hwpRo.exe"
Name: "{group}\작업 폴더 정리"; Filename: "{app}\tools\clean.cmd"; IconFilename: "{app}\hwpRo.exe"
Name: "{group}\마스터 비밀번호 재설정"; Filename: "{app}\tools\reset-master.cmd"; IconFilename: "{app}\hwpRo.exe"
Name: "{group}\HTTPS 인증서"; Filename: "{app}\tools\cert.cmd"; IconFilename: "{app}\hwpRo.exe"
Name: "{group}\사용 설명서"; Filename: "{app}\docs\사용-설명서.html"
Name: "{group}\저작권과 오픈소스 고지"; Filename: "{app}\docs\licenses\README.txt"
Name: "{group}\hwpRo 제거"; Filename: "{uninstallexe}"
Name: "{autodesktop}\hwpRo"; Filename: "{app}\hwpRo.exe"; Parameters: "--open"; Flags: runminimized

[InstallDelete]
; 1.0.22 까지는 「시작 프로그램」으로 켰다(로그인해야 켜짐). 이제 부팅 작업으로 켜니 지운다(H33)
Type: files; Name: "{commonstartup}\hwpRo.lnk"

[Run]
; 회원 출입구가 켜져 있고 인증서가 없으면 HTTPS 인증서를 새로 만든다. 실패해도 http 로 켜진다 (docs/plan-https.md)
; 끝나면 서버를 부팅 작업(작업 스케줄러, 시스템 계정)으로 등록하고 켠다 — 재부팅 뒤 아무도 로그인하지 않아도 켜진다(H33, bujaRo 와 같은 방식)
Filename: "{app}\hwpRo.exe"; Parameters: "--cert-auto"; StatusMsg: "HTTPS 인증서를 준비하는 중..."; Flags: runasoriginaluser runhidden waituntilterminated; AfterInstall: RegisterTask
Filename: "{app}\hwpRo.exe"; Parameters: "--open"; Description: "hwpRo 열기"; Flags: postinstall nowait runasoriginaluser runminimized skipifsilent

[UninstallRun]
Filename: "schtasks.exe"; Parameters: "/End /TN hwpRo"; Flags: runhidden; RunOnceId: "EndTask"
Filename: "schtasks.exe"; Parameters: "/Delete /TN hwpRo /F"; Flags: runhidden; RunOnceId: "DelTask"
Filename: "{app}\hwpRo.exe"; Parameters: "--stop"; Flags: runhidden; RunOnceId: "StopServer"
Filename: "taskkill.exe"; Parameters: "/F /IM hwpRo.exe"; Flags: runhidden; RunOnceId: "KillServer"
Filename: "netsh.exe"; Parameters: "advfirewall firewall delete rule name=""hwpRo 회원 출입구"""; Flags: runhidden; RunOnceId: "DelFw"
Filename: "netsh.exe"; Parameters: "advfirewall firewall delete rule name=""hwpRo 공용 네트워크 막음"""; Flags: runhidden; RunOnceId: "DelFwBlock"
; 옛 판(1.0.10까지)의 '공용 네트워크 막음'과 Windows 가 묻기 창에서 만든 이 프로그램의 규칙(hwpro.exe TCP·UDP)도 지운다
Filename: "netsh.exe"; Parameters: "advfirewall firewall delete rule name=all program=""{app}\hwpRo.exe"""; Flags: runhidden; RunOnceId: "DelFwProg"

[Code]
var
  WorkPage: TInputDirWizardPage;
  PortPage: TInputQueryWizardPage;
  LanPage: TInputOptionWizardPage;

{ 새 판 올리기: 설정 파일이 이미 있다 }
function IsUpgrade(): Boolean;
begin
  Result := FileExists(ExpandConstant('{app}\settings.json'));
end;

{ JSON 글: 따옴표·역슬래시를 막고, 한글 등은 \uXXXX 로(설정 파일을 ASCII 로만 쓴다. Inno 의 파일 쓰기는 Ansi 라 한글이 깨진다) }
function JsonStr(S: String): String;
var
  I: Integer;
  C: Char;
begin
  Result := '"';
  for I := 1 to Length(S) do
  begin
    C := S[I];
    if C = '"' then Result := Result + '\"'
    else if C = '\' then Result := Result + '\\'
    else if Ord(C) > 126 then Result := Result + '\u' + Lowercase(Format('%.4x', [Ord(C)]))
    else if Ord(C) < 32 then Result := Result + ' '
    else Result := Result + C;
  end;
  Result := Result + '"';
end;

procedure InitializeWizard();
begin
  WorkPage := CreateInputDirPage(wpSelectDir, '작업 폴더', '문서와 회원 정보를 둘 폴더를 고르십시오.',
    '문서 폴더(hwpRo-docs)·저장 전 백업·휴지통·회원 정보가 이 폴더에 들어갑니다. 이미 쓰던 작업 폴더가 있으면 그 폴더를 고르면 그대로 이어 씁니다.' + #13#10 +
    'hwpRo 를 지워도 이 폴더는 지우지 않습니다.', False, '');
  WorkPage.Add('');
  WorkPage.Values[0] := ExpandConstant('{sd}\work_hwpRo');

  PortPage := CreateInputQueryPage(WorkPage.ID, '포트', '브라우저로 들어올 포트를 정하십시오.',
    '마스터는 이 PC 에서 http://127.0.0.1:마스터포트 로, 회원은 사무실 PC 에서 http://이PC주소:회원포트 로 들어옵니다. 다른 프로그램이 쓰지 않는 포트여야 합니다. 잘 모르면 그대로 두십시오.');
  PortPage.Add('마스터 포트(이 PC):', False);
  PortPage.Add('회원 포트(사무실 PC):', False);
  PortPage.Values[0] := '8787';
  PortPage.Values[1] := '8788';

  LanPage := CreateInputOptionPage(PortPage.ID, '회원 접속', '사무실의 다른 PC 에서도 들어오게 할까요?',
    '켜면 Windows 방화벽에 회원 포트를 엽니다(개인·공용 네트워크 모두). 끄면 이 PC 에서만 씁니다.' + #13#10 +
    'hwpRo 는 HTTP 로 주고받으므로 모르는 사람이 함께 쓰는 네트워크(손님용 와이파이 등)에서는 끄십시오.', False, False);
  LanPage.Add('다른 PC 에서도 들어오게 한다');
  LanPage.Values[0] := True;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := ((PageID = WorkPage.ID) or (PageID = PortPage.ID) or (PageID = LanPage.ID)) and IsUpgrade();
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  A, B: Integer;
begin
  Result := True;
  if CurPageID = WorkPage.ID then
  begin
    if Trim(WorkPage.Values[0]) = '' then begin MsgBox('작업 폴더를 고르십시오.', mbError, MB_OK); Result := False; end;
  end;
  if CurPageID = PortPage.ID then
  begin
    A := StrToIntDef(Trim(PortPage.Values[0]), 0);
    B := StrToIntDef(Trim(PortPage.Values[1]), 0);
    if (A < 1) or (A > 65535) or (B < 1) or (B > 65535) then begin MsgBox('포트는 1~65535 사이 숫자여야 합니다.', mbError, MB_OK); Result := False; end
    else if A = B then begin MsgBox('마스터 포트와 회원 포트는 달라야 합니다.', mbError, MB_OK); Result := False; end;
  end;
end;

{ 파일을 바꾸기 전에 돌고 있는 서버를 끈다(판 올리기) }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Result := '';
  Exec('schtasks.exe', '/End /TN hwpRo', '', SW_HIDE, ewWaitUntilTerminated, Code);
  if FileExists(ExpandConstant('{app}\hwpRo.exe')) then
    Exec(ExpandConstant('{app}\hwpRo.exe'), '--stop', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec('taskkill.exe', '/F /IM hwpRo.exe', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Sleep(1000);
end;

procedure WriteSettings();
var
  Work, Lan: String;
begin
  Work := Trim(WorkPage.Values[0]);
  ForceDirectories(Work + '\hwpRo-docs\공유');
  if LanPage.Values[0] then Lan := Trim(PortPage.Values[1]) else Lan := 'null';
  SaveStringToFile(ExpandConstant('{app}\settings.json'),
    '{' + #13#10 +
    '  "workDir": ' + JsonStr(Work) + ',' + #13#10 +
    '  "port": ' + Trim(PortPage.Values[0]) + ',' + #13#10 +
    '  "lanPort": ' + Lan + #13#10 +
    '}' + #13#10, False);
end;

{ 회원 포트를 개인·도메인 네트워크에만 연다(이 프로그램·이 포트만) }
{ 판 올리기: 설정 파일의 lanPort(회원 포트). null 이거나 못 찾으면 빈 글 }
function ExistingLanPort(): String;
var
  S: AnsiString;
  I, J: Integer;
begin
  Result := '';
  if not LoadStringFromFile(ExpandConstant('{app}\settings.json'), S) then Exit;
  I := Pos('"lanPort"', S);
  if I = 0 then Exit;
  I := I + 9;
  while (I <= Length(S)) and ((S[I] = ':') or (S[I] = ' ')) do I := I + 1;
  J := I;
  while (J <= Length(S)) and (S[J] >= '0') and (S[J] <= '9') do J := J + 1;
  if J > I then Result := Copy(S, I, J - I);
end;

{ 방화벽: 이 프로그램의 규칙을 모두 지우고(Windows 가 묻기 창에서 만든 'hwpro.exe' TCP·UDP 허용, 옛 판의 '공용 네트워크 막음' 포함)
  회원 포트 허용 하나만 둔다. 모든 네트워크(개인·도메인·공용)에서 연다: 서버 PC 의 네트워크가 '공용'이면 인터넷(포트 포워딩)으로도
  사내에서도 못 들어오던 것을 없앤다(사용자 결정 2026-12-11, bujaRo 와 같은 방식). 공용 네트워크까지 덮는 규칙이 있으면
  Windows 가 '액세스 허용'을 묻지 않아 규칙이 3개로 늘지 않는다(2026-12-02 보고) }
procedure OpenFirewall(Port: String);
var
  Code: Integer;
  Prog: String;
begin
  Prog := ExpandConstant('{app}\hwpRo.exe');
  Exec('netsh.exe', 'advfirewall firewall delete rule name=all program="' + Prog + '"', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec('netsh.exe', 'advfirewall firewall delete rule name="hwpRo 회원 출입구"', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec('netsh.exe', 'advfirewall firewall delete rule name="hwpRo 공용 네트워크 막음"', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec('netsh.exe', 'advfirewall firewall add rule name="hwpRo 회원 출입구" dir=in action=allow program="' + Prog +
    '" protocol=TCP localport=' + Port + ' profile=any', '', SW_HIDE, ewWaitUntilTerminated, Code);
  if Code <> 0 then MsgBox('방화벽에 회원 포트를 열지 못했습니다(' + IntToStr(Code) + '). 사용 설명서 9-1 을 보십시오.', mbError, MB_OK);
end;

{ 서버를 부팅 작업으로 등록하고 켠다(H33, bujaRo RegisterService 와 같은 방식). 시스템 계정이라 로그인 없이 켜진다 }
procedure RegisterTask();
var
  Code: Integer;
begin
  WizardForm.StatusLabel.Caption := 'hwpRo 서버를 부팅 때 켜지게 등록하는 중...';
  Exec('schtasks.exe', '/Create /TN hwpRo /SC ONSTART /RU SYSTEM /RL HIGHEST /TR "\"' + ExpandConstant('{app}\hwpRo.exe') + '\" --service" /F', '', SW_HIDE, ewWaitUntilTerminated, Code);
  if Code <> 0 then
  begin
    MsgBox('서버를 부팅 작업으로 등록하지 못했습니다(' + IntToStr(Code) + '). 바탕 화면의 hwpRo 로 켤 수 있지만, 재부팅 뒤에는 다시 켜야 합니다. 사용 설명서 9장을 보십시오.', mbError, MB_OK);
    Exit;
  end;
  { schtasks 기본값은 「배터리면 시작 안 함 · 배터리로 바뀌면 멈춤 · 72시간 뒤 멈춤」 — 셋 다 푼다 }
  Exec('powershell.exe', '-NoProfile -ExecutionPolicy Bypass -Command "try { $t = Get-ScheduledTask -TaskName hwpRo -ErrorAction Stop; $t.Settings.DisallowStartIfOnBatteries = $false; $t.Settings.StopIfGoingOnBatteries = $false; $t.Settings.ExecutionTimeLimit = ''PT0S''; Set-ScheduledTask -InputObject $t -ErrorAction Stop | Out-Null } catch { exit 1 }"', '', SW_HIDE, ewWaitUntilTerminated, Code);
  if Code <> 0 then MsgBox('서버 작업의 전원 · 실행 시간 조건을 풀지 못했습니다(' + IntToStr(Code) + '). 노트북을 배터리로 켜면 서버가 안 뜰 수 있습니다.', mbError, MB_OK);
  Exec('schtasks.exe', '/Run /TN hwpRo', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Sleep(3000);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Port: String;
begin
  if CurStep <> ssPostInstall then Exit;
  if IsUpgrade() then
  begin
    { 판 올리기도 방화벽을 다시 맞춘다(옛 판이 남긴 겹친 규칙 정리). 회원 포트를 끈 설치면 건드리지 않는다 }
    Port := ExistingLanPort();
    if Port <> '' then OpenFirewall(Port);
    Exit;
  end;
  WriteSettings();
  if LanPage.Values[0] then OpenFirewall(Trim(PortPage.Values[1]));
end;
