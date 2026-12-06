@echo off
chcp 936 >nul
title HandMirror - 推送并部署
cd /d "%~dp0"
echo ================================================
echo   灵巧手镜像 - 推送并部署
echo ================================================
echo.
echo   目标仓库: https://github.com/changey2/hand-mirror
echo.
echo   正在推送, 首次会弹出 GitHub 登录窗口, 登录一次即可
echo.
git remote remove origin 2>nul
git remote add origin https://github.com/changey2/hand-mirror.git
git branch -M main
git push -u origin main

if errorlevel 1 goto FAIL

echo.
echo ================================================
echo   推送成功
echo.
echo   1) 打开 https://github.com/changey2/hand-mirror/actions
echo      看 Deploy static site to Pages 是否在跑
echo   2) 等 1-2 分钟, 访问:
echo      https://changey2.github.io/hand-mirror/
echo ================================================
echo.
pause
exit /b 0

:FAIL
echo.
echo   推送失败. 常见原因:
echo     a) 仓库还没创建
echo     b) 登录窗口被取消
echo     c) 网络需要代理
echo.
pause
exit /b 1
