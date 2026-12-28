; AIIT-Setup.exe: the device agent, tray and a private Node.js for the current user. No administrator rights.
; Built by scripts\build-windows-exe.ps1, which prepares StageDir and passes the three defines.
#ifndef StageDir
  #error Run scripts\build-windows-exe.ps1 instead of compiling this file directly.
#endif
#define PowerShell "{sys}\WindowsPowerShell\v1.0\powershell.exe"
#define Scripts "{app}\apps\desktop\windows"
#define Hidden "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File"

[Setup]
AppId={{6E0B0C5C-5B0E-4C43-9C0D-2B7B4B1B6A51}
AppName=AIIT
AppVersion={#AppVersion}
AppPublisher=AIIT
DefaultDirName={localappdata}\AIIT
PrivilegesRequired=lowest
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableFinishedPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir={#OutputDir}
OutputBaseFilename=AIIT-Setup
SetupIconFile=aiit.ico
UninstallDisplayIcon={#Scripts}\aiit.ico
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=no

[InstallDelete]
; An update replaces the program folders completely. The enrollment in .data is kept.
Type: filesandordirs; Name: "{app}\apps"
Type: filesandordirs; Name: "{app}\packages"
Type: filesandordirs; Name: "{app}\node_modules"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autoprograms}\AIIT"; Filename: "{#PowerShell}"; Parameters: "{#Hidden} ""{#Scripts}\aiit-setup-gui.ps1"""; WorkingDir: "{app}"; IconFilename: "{#Scripts}\aiit.ico"
Name: "{autoprograms}\AIIT Connection Settings"; Filename: "{#PowerShell}"; Parameters: "{#Hidden} ""{#Scripts}\aiit-setup-gui.ps1"" -Reconfigure"; WorkingDir: "{app}"; IconFilename: "{#Scripts}\aiit.ico"
Name: "{autodesktop}\AIIT"; Filename: "{#PowerShell}"; Parameters: "{#Hidden} ""{#Scripts}\aiit-setup-gui.ps1"""; WorkingDir: "{app}"; IconFilename: "{#Scripts}\aiit.ico"

[Run]
Filename: "{#PowerShell}"; Parameters: "{#Hidden} ""{#Scripts}\aiit-setup-gui.ps1"""; WorkingDir: "{app}"; Flags: nowait skipifsilent

[UninstallRun]
Filename: "{#PowerShell}"; Parameters: "{#Hidden} ""{#Scripts}\uninstall-aiit.ps1"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveAiitTasks"

[UninstallDelete]
Type: files; Name: "{app}\setup.json"
Type: files; Name: "{app}\server-ca.pem"

[Code]
// A running agent keeps node.exe open, so an update stops it first. The setup script starts it again.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Script: String;
  Code: Integer;
begin
  Result := '';
  Script := ExpandConstant('{#Scripts}\stop-aiit.ps1');
  if FileExists(Script) then
    Exec(ExpandConstant('{#PowerShell}'), '{#Hidden} "' + Script + '"', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;
