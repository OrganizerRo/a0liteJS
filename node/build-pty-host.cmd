@echo off
setlocal

if not defined PELLESC_HOME set "PELLESC_HOME=%ProgramFiles%\PellesC"
if not exist "%PELLESC_HOME%\Bin\pocc.exe" (
  echo Pelles C not found. Set PELLESC_HOME to its installation directory. 1>&2
  exit /b 1
)

set "PATH=%PELLESC_HOME%\Bin;%PATH%"
set "INCLUDE=%PELLESC_HOME%\Include;%PELLESC_HOME%\Include\Win;%INCLUDE%"
set "LIB=%PELLESC_HOME%\Lib;%PELLESC_HOME%\Lib\Win64;%LIB%"
set "OUT=%~dp0out"
if not exist "%OUT%" mkdir "%OUT%"
if errorlevel 1 exit /b 1

pocc.exe /Tx64-coff /Ze /MT /O2 /D_WIN32_WINNT=0x0A00 /DNTDDI_VERSION=0x0A000006 /Fo"%OUT%\pty-host.obj" "%~dp0native\pty-host.c"
if errorlevel 1 exit /b 1

polink.exe /MACHINE:X64 /SUBSYSTEM:CONSOLE /OUT:"%OUT%\pty-host.exe" /LIBPATH:"%PELLESC_HOME%\Lib\Win64" /LIBPATH:"%PELLESC_HOME%\Lib" "%OUT%\pty-host.obj" kernel32.lib
if errorlevel 1 exit /b 1
