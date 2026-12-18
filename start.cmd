@echo off
cd /d "%~dp0"
echo Suanxin Ink Web P1: http://127.0.0.1:4173
node scripts\serve.mjs
if errorlevel 1 pause
