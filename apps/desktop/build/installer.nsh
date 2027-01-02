# electron-builder includes this file in the Windows installer by its name.
#
# An update runs the installed version's uninstaller first, and that one moves
# the app away file by file. When a security program stops it halfway, the
# stock installer gives up and leaves an app that cannot start. These hooks
# finish the installation instead, but only when files are gone: an app the
# uninstaller left whole (a file was in use, it put everything back) still
# stops the update, as before.

!ifndef BUILD_UNINSTALLER
  Var installedFileCount

  # $perUserInstallationFolder is where the installed version lives. It is empty
  # on a first install, and an empty path here would count the whole drive.
  # $INSTDIR can be another folder, when Setup is run with /D=.
  # /G=1 counts subfolders too; without it GetSize uses whatever is in $7.
  !macro countInstalledFiles COUNT
    StrCpy ${COUNT} 0
    ${if} $perUserInstallationFolder != ""
      ${GetSize} "$perUserInstallationFolder" "/G=1" $0 ${COUNT} $2
      ClearErrors
    ${endif}
  !macroend

  !macro customInit
    !insertmacro countInstalledFiles $installedFileCount
  !macroend

  # Replaces the stock check. $R0 is the uninstaller's exit code. The error flag
  # means the last try could not start it, and the stock installer goes ahead
  # then too. The exit code cannot tell a whole app from a half-removed one:
  # both can end in 2.
  !macro customUnInstallCheck
    ${if} ${Errors}
      DetailPrint "The old version's uninstaller could not be started."
    ${elseif} $R0 != 0
      !insertmacro countInstalledFiles $1
      ${if} $1 >= $installedFileCount
      ${andIf} ${FileExists} "$perUserInstallationFolder\${APP_EXECUTABLE_FILENAME}"
      ${andIf} ${FileExists} "$perUserInstallationFolder\resources\app.asar"
        # /SD: without it this box also opens in a silent update, and waits.
        MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0" /SD IDOK
        SetErrorLevel 2
        Quit
      ${endif}
      DetailPrint "The old version was only partly removed ($R0). Installing over it."
    ${endif}
    ClearErrors
  !macroend
!endif
