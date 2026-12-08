@echo off
chcp 65001 >nul
title San Choi Mo Hinh 3D - Server
set "NODE_EXE=node"
where node >nul 2>&1
if errorlevel 1 (
    if exist "E:\node.exe" (
        set "NODE_EXE=E:\node.exe"
    ) else (
        echo Khong tim thay Node.js tren may!
        pause
        exit /b 1
    )
)
"%NODE_EXE%" "%~dp0server.cjs"
if errorlevel 1 (
    echo.
    echo Server gap loi khi khoi dong.
    pause
)
