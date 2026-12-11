@echo off
chcp 65001 >nul
title XFrame - X Video Frame Grabber
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1"
if errorlevel 1 pause
