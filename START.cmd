@echo off
rem Starts the Rachisu site-office system and opens it in the browser.
cd /d "%~dp0"
if not exist node_modules call npm install
if not exist data\rachisu.db call npm run seed
if not exist web\dist\index.html call npm run build
start "" http://127.0.0.1:4100
node server\index.js
