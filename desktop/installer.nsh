; Offers Margin under "Open with" for PDFs without taking over as the default.
!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\Margin.pdf" "" "PDF document"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Margin.pdf\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Margin.pdf\shell\open\command" "" '"$appExe" "%1"'
  WriteRegStr SHELL_CONTEXT "Software\Classes\.pdf\OpenWithProgids" "Margin.pdf" ""
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
; Removing Margin removes everything it kept; updating it keeps everything.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey SHELL_CONTEXT "Software\Classes\Margin.pdf"
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.pdf\OpenWithProgids" "Margin.pdf"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
    SetShellVarContext current
    RMDir /r "$APPDATA\Margin Desktop"
    RMDir /r "$LOCALAPPDATA\margin-pdf-reader-updater"
  ${endIf}
!macroend
