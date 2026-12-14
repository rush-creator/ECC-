@echo off
rem Claude sync launcher: double-click, or run "sync", "sync add <folder>", "sync status"
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0sync.ps1" %*
if "%~1"=="" pause
